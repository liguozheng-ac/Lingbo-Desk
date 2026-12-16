import test from 'node:test';
import assert from 'node:assert/strict';
import { approvalRef, createApprovalTurns, createTaskNoticeQueue, taskNoticeBusy } from '../../desktop/bridges/task-notices.mjs';
import { teamTaskNotice } from '../../desktop/bridges/team-notices.mjs';
import { approvalAnnouncement, spokenTaskText } from '../team-chat.mjs';

test('buffered ASR finalization keeps notices behind the user even after capture releases its slot', () => {
  const base = { sessionId: 'owner', activeSessionId: 'owner', sending: false, inputActive: false, activeTurns: [] };
  assert.equal(taskNoticeBusy({ ...base, inputPhase: 'finalizing' }), true);
  assert.equal(taskNoticeBusy({ ...base, inputPhase: 'pending' }), true);
  assert.equal(taskNoticeBusy({ ...base, inputPhase: 'settled' }), false);
  assert.equal(taskNoticeBusy({ ...base, activeTurns: [{ sessionId: 'owner', turnId: 'playing' }] }), true);
  assert.equal(taskNoticeBusy({ ...base, sending: true }), true);
  assert.equal(taskNoticeBusy({ ...base, activeSessionId: 'other' }), true);
});

function clock() {
  const pending = new Map(); let next = 0;
  return {
    setTimeout(fn) { const id = ++next; pending.set(id, fn); return id; },
    clearTimeout(id) { pending.delete(id); },
    async tick() { const entry = pending.entries().next().value; assert.ok(entry, 'expected scheduled tick'); pending.delete(entry[0]); await entry[1](); },
    get size() { return pending.size; },
  };
}

const uuid = '11111111-2222-4333-8444-555555555555'
const task = { id: 'team-' + uuid, sessionId: 'owner', version: 1, status: 'awaiting_approval', pendingApprovals: 1, approvalRevision: 'a'.repeat(64) }
const key = 'team:' + task.id

test('reviewed while queued behind other speech: running drops approval but keeps completion', async () => {
  const timers = clock(), delivered = []
  let busy = true
  const queue = createTaskNoticeQueue({ timers, isBusy: () => busy, deliver: async (_, notice) => delivered.push(notice.text) })
  const turns = createApprovalTurns({ queue, interrupt: assert.fail })
  const item = teamTaskNotice(task)
  assert(!item.notice.text.includes(task.id))
  queue.enqueue(key, 'owner', { ...item.notice, approval: turns.update(key, task) })
  await timers.tick()
  turns.update(key, { ...task, status: 'running', pendingApprovals: 0 })
  busy = false
  await timers.tick()
  assert.deepEqual(delivered, [])
  queue.enqueue(key, 'owner', { text: 'verified' })
  turns.update(key, { ...task, status: 'completed' })
  await timers.tick()
  assert.deepEqual(delivered, ['verified'])
})

test('approval changes during synthesis or playback only interrupt the matching turn once', async () => {
  const stopped = [], gate = Promise.withResolvers()
  const turns = createApprovalTurns({ queue: createTaskNoticeQueue({}), interrupt: t => stopped.push(t), current: () => gate.promise })
  const bind = t => ({ sessionId: t.sessionId, turnId: turns.bind(key, t.sessionId, { approval: turns.update(key, t) }).messageId })
  const first = bind(task)
  assert.equal(turns.header(first), approvalRef(task))
  const pending = turns.canPlay(first)
  turns.update(key, task)
  assert.deepEqual(stopped, [])
  const second = bind({ ...task, approvalRevision: 'b'.repeat(64) })
  gate.resolve(true)
  assert.equal(await pending, false)
  assert.equal(turns.header(first), 'approval:expired')
  assert.equal(await turns.canPlay(second), true)
  assert.deepEqual(stopped, [first])
  for (const status of ['running', 'completed']) turns.update(key, { ...task, status })
  assert.deepEqual(stopped, [first, second])
  assert.equal(await turns.canPlay(second), false)
  assert.equal(await turns.canPlay({ sessionId: 'owner', turnId: 'normal' }), true)
  assert.equal(turns.header({ ...second, sessionId: 'different' }), undefined)
})

test('work approval is scoped to its owner and action, and the audio guard fails closed offline', async () => {
  const job = { ...task, id: 'work-' + uuid, approval: { id: uuid } }
  const work = { jobs: new Map([[job.id, job]]) }
  const ref = approvalRef(job)
  assert.equal(approvalAnnouncement(ref, 'owner', {}, work), '请到工作台确认文件操作。')
  assert.equal(approvalAnnouncement(ref, 'other', {}, work), '')
  job.approval = null
  assert.equal(approvalAnnouncement(ref, 'owner', {}, work), '')
  const turns = createApprovalTurns({ current: async () => { throw Error('offline') } })
  const notice = turns.bind('work:' + job.id, 'owner', { approval: ref })
  assert.equal(await turns.canPlay({ sessionId: 'owner', turnId: notice.messageId }), false)
})

test('speech omits system task identifiers but preserves ordinary names, numbers and UUIDs', () => {
  for (const prefix of ['work','report','team','external']) {
    assert.equal(spokenTaskText('任务编号是 ' + prefix + '-' + uuid + '。'), '这项任务。')
    assert.equal(spokenTaskText(prefix + '-' + uuid + '已完成'), '这项任务已完成')
  }
  const text = '批次 LB-1148，小计 1572 CNY，采购对比.md，' + uuid
  assert.equal(spokenTaskText(text), text)
})

test('task notices wait for conversation/playback idle and coalesce statuses for one task', async () => {
  const timers = clock(), delivered = []; let busy = true;
  const queue = createTaskNoticeQueue({ timers, isBusy: () => busy, deliver: async (session, notice) => delivered.push({ session, notice }) });
  queue.enqueue('task-a', 'owner', { text: 'waiting for approval' });
  await timers.tick(); assert.deepEqual(delivered, []);
  queue.enqueue('task-a', 'owner', { text: 'completed' });
  queue.enqueue('task-b', 'owner', { text: 'other completed' });
  await timers.tick(); assert.deepEqual(delivered, []);
  busy = false;
  await timers.tick(); assert.deepEqual(delivered, [{ session: 'owner', notice: { text: 'completed' } }]);
  // Generation can settle before audio. The next notice must still observe busy.
  busy = true; await timers.tick(); assert.equal(delivered.length, 1);
  busy = false; await timers.tick(); assert.equal(delivered.length, 2);
  assert.equal(timers.size, 0); queue.close();
});

test('closing a waiting notice queue never sends it later or blocks another session', async () => {
  const timers = clock(), delivered = [];
  const queue = createTaskNoticeQueue({ timers, isBusy: session => session === 'inactive', deliver: async session => delivered.push(session) });
  queue.enqueue('a', 'inactive', { text: 'hold' }); queue.enqueue('b', 'active', { text: 'deliver' });
  await timers.tick(); assert.deepEqual(delivered, ['active']);
  assert.equal(timers.size, 1); queue.close(); assert.equal(timers.size, 0);
  queue.enqueue('c', 'active', { text: 'closed' }); assert.equal(timers.size, 0);
});

test('a failed notice releases delivery and the queue retains only its bounded latest entries', async () => {
  const timers = clock(), delivered = [], failures = [];
  const queue = createTaskNoticeQueue({ timers, limit: 2, isBusy: () => false, deliver: async (_session, notice) => { delivered.push(notice.text); if (notice.text === 'fail') throw new Error('fixture'); }, onError: error => failures.push(error.message) });
  queue.enqueue('old', 'owner', { text: 'evicted' }); queue.enqueue('a', 'owner', { text: 'fail' }); queue.enqueue('b', 'owner', { text: 'latest' });
  await timers.tick(); await timers.tick();
  assert.deepEqual(delivered, ['fail', 'latest']); assert.deepEqual(failures, ['fixture']); assert.equal(timers.size, 0); queue.close();
});
test('answering in the workspace discards the queued question but preserves other notices', async () => {
  const timers = clock(), spoken = [];
  const queue = createTaskNoticeQueue({ timers, isBusy: () => false, deliver: async (_, item) => spoken.push(item.text) });
  queue.enqueue('question:a', 'owner', { text: 'waiting' });
  queue.enqueue('work:b', 'owner', { text: 'done' });
  queue.discard('question:a');
  await timers.tick();
  assert.deepEqual(spoken, ['done']);
  queue.close();
});
