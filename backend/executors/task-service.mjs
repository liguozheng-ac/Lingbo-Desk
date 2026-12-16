import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { atomicJSON, realTarget } from '../work-policy.mjs';
import { normalizeAcceptance } from '../work-acceptance.mjs';
import { withinTime } from '../../runtime/worker-process.mjs';

export const externalTerminal = new Set(['finished', 'completed', 'cancelled', 'failed', 'interrupted']);
const validStatuses = new Set(['queued', 'starting', 'running', 'awaiting_approval', 'cancel_requested', ...externalTerminal]);
const ownerValid = value => typeof value === 'string' && /^[A-Za-z0-9_:.-]{1,200}$/.test(value);
const digest = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
const now = () => new Date().toISOString();
const defaultSanitize = value => String(value).replace(/\bsk-[\w.-]+|Bearer\s+\S+/gi, '[REDACTED]');

/** Adapters own protocols/processes; this service owns durable task intent.
 * open({cwd, externalSessionId, signal, onUpdate, onPermission}) must return
 * {sessionId, prompt(text), cancel(), close()}. close resolves only once the
 * owned runtime has stopped. Updates/permissions always name their sessionId.
 * No native tool result is converted into an internal work_* receipt here.
 */
export class ExternalTaskService {
  constructor(directory, { registry, coordinator, authorizeWorkspace, verify = async () => ({ verified: false }), sanitize = defaultSanitize, record = () => {}, taskTimeoutMs = 600000, verificationTimeoutMs = 30000, cleanupTimeoutMs = 10000, approvalTimeoutMs = 120000, retryMs = 250 } = {}) {
    if (!registry || !coordinator || typeof authorizeWorkspace !== 'function') throw new Error('外部任务服务依赖缺失');
    Object.assign(this, { directory, registry, coordinator, authorizeWorkspace, verify, sanitize, record, taskTimeoutMs, verificationTimeoutMs, cleanupTimeoutMs, approvalTimeoutMs, retryMs });
    this.jobs = new Map(); this.active = new Map(); this.quarantines = new Map(); this.warnings = []; this.closing = false;
    fs.mkdirSync(directory, { recursive: true });
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isFile() || !/^external-[a-f0-9-]{36}\.json$/.test(entry.name)) continue;
      try {
        const file = path.join(directory, entry.name); if (fs.statSync(file).size > 512000) throw new Error('oversized');
        const job = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (job.schema !== 1 || job.kind !== 'external' || entry.name !== job.id + '.json' || !ownerValid(job.sessionId) || !ownerValid(job.requestId) || typeof job.rootId !== 'string' || typeof job.executor !== 'string' || typeof job.cwd !== 'string' || !path.isAbsolute(job.cwd) || typeof job.request !== 'string' || job.request.length > 8000 || typeof job.fingerprint !== 'string' || !validStatuses.has(job.status) || !['not_sent','unknown','acknowledged'].includes(job.sendState) || !Array.isArray(job.events) || job.events.length > 100 || !Number.isInteger(job.version)) throw new Error('invalid');
        normalizeAcceptance(job.acceptance);
        if(job.stages && (!Array.isArray(job.stages)||job.stages.length>2||job.stages.some(s=>!s||typeof s.id!=='string'||typeof s.label!=='string'||!['waiting','connecting','running','returned'].includes(s.phase))))delete job.stages;
        job.approval = null;
        if (job.runtimeStopped === false || job.quarantined) {
          job.quarantined = true; job.status = 'interrupted'; job.uncertain = true;
          job.error = '上次执行器未确认退出，目录已隔离；先在外部客户端核对并停止原任务，再明确确认解除隔离。';
          this.quarantines.set(job.id, this.coordinator.quarantine(job.id, [job.cwd])); this.write(job);
        }
        if (!externalTerminal.has(job.status)) {
          job.status = 'interrupted'; job.uncertain = job.sendState !== 'not_sent';
          job.error = '服务已中断。原有动作不会自动重放；核对外部会话和文件后再明确继续。';
          job.approval = null; this.write(job);
        }
        this.jobs.set(job.id, job);
      } catch { this.recoveryUnsafe = true; this.warnings.push('外部任务状态损坏，保留原文件且未自动执行；新外部任务已禁用，需先检查历史执行器'); }
    }
  }
  write(job) { job.updatedAt = now(); atomicJSON(path.join(this.directory, job.id + '.json'), job); }
  publish(job) { this.write(job); try { this.record({ type: 'external.snapshot', at: Date.now(), data: this.snapshot(job) }); } catch { if (!this.warnings.includes('外部任务状态已保存，但通知暂未送达')) this.warnings.push('外部任务状态已保存，但通知暂未送达'); } }
  snapshot(job) { return structuredClone(job); }
  list(sessionId) { return [...this.jobs.values()].filter(j => !sessionId || j.sessionId === sessionId).map(j => this.snapshot(j)); }
  find(sessionId, id) {
    const job = this.jobs.get(id);
    if (!job || job.sessionId !== sessionId) throw new Error('当前会话没有此外部任务');
    return job;
  }
  workspace(job) {
    const cwd = this.authorizeWorkspace(job.rootId, job.sessionId);
    if (typeof cwd !== 'string' || !path.isAbsolute(cwd) || realTarget(cwd) !== job.cwd || !fs.statSync(cwd).isDirectory()) throw new Error('工作目录授权已经变化，请重新选择任务目录');
    return cwd;
  }
  create(sessionId, requestId, { executor, rootId, request, acceptance = [] } = {}) {
    if (this.closing) throw new Error('外部任务服务正在关闭');
    if (this.recoveryUnsafe) throw new Error('外部任务恢复记录损坏，请先核对历史执行器和任务状态');
    if (!ownerValid(sessionId) || !ownerValid(requestId) || typeof request !== 'string' || !request.trim() || request.length > 8000 || typeof rootId !== 'string') throw new Error('外部任务参数无效');
    acceptance = normalizeAcceptance(acceptance);
    if (acceptance.some(item => item.allowRename)) throw new Error('外部执行器尚不支持基于导出回执的自动另存验收');
    const adapter=this.registry.get(executor);
    const fingerprint = digest({ executor, rootId, request: request.trim(), acceptance });
    const old = [...this.jobs.values()].find(j => j.sessionId === sessionId && j.requestId === requestId);
    if (old) { if (old.fingerprint !== fingerprint) throw new Error('同一请求编号不能提交不同要求'); return this.snapshot(old); }
    if ([...this.jobs.values()].filter(j => !externalTerminal.has(j.status)).length >= 10) throw new Error('外部任务队列已满');
    const cwd = this.authorizeWorkspace(rootId, sessionId);
    if (typeof cwd !== 'string' || !path.isAbsolute(cwd) || !fs.statSync(realTarget(cwd)).isDirectory()) throw new Error('请选择已授权的本机具体目录');
    const job = { schema: 1, kind: 'external', id: 'external-' + crypto.randomUUID(), sessionId, requestId, fingerprint, executor, targetLabel: adapter.label, stages: adapter.capabilities.stages?.map(({id,label})=>({id,label,phase:'waiting'})), rootId, cwd: realTarget(cwd), request: request.trim(), acceptance: structuredClone(acceptance), status: 'queued', version: 1, attempt: 0, sendState: 'not_sent', runtimeStopped: true, quarantined: false, externalSessionId: null, events: [], result: '', resultTruncated: false, approval: null, uncertain: false, createdAt: now(), updatedAt: now() };
    this.jobs.set(job.id, job);
    try { this.publish(job); } catch (error) { this.jobs.delete(job.id); throw error; }
    this.schedule(0); return this.snapshot(job);
  }
  schedule(delay = this.retryMs) {
    if (this.closing || this.timer || this.active.size || ![...this.jobs.values()].some(j => j.status === 'queued')) return;
    this.timer = setTimeout(() => { this.timer = null; this.pump(); }, delay); this.timer.unref?.();
  }
  pump() {
    if (this.closing || this.active.size) return;
    for (const job of this.jobs.values()) {
      if (job.status !== 'queued') continue;
      try {
        this.workspace(job);
        const release = this.coordinator.tryAcquire(job.id, [job.cwd]);
        if (!release) continue;
        const runtime = { controller: new AbortController(), release, tools: new Map(), pending: new Map(), acceptUpdates: true, stopped: false };
        this.active.set(job.id, runtime);
        runtime.done = this.run(job, runtime); runtime.done.catch(() => {}); return;
      } catch { job.status = 'failed'; job.error = '任务启动前目录授权或运行条件已变化'; this.publish(job); }
    }
    this.schedule();
  }
  addEvent(job, type, detail) {
    job.events.push({ at: now(), type, detail: this.sanitize(detail).slice(0,1200) });
    if (job.events.length > 100) job.events.splice(0, job.events.length - 100);
  }
  onUpdate(job, runtime, event) {
    if (!runtime.acceptUpdates || event.sessionId !== job.externalSessionId || runtime.controller.signal.aborted) return;
    if (event.type === 'member-session') {
      if(!Number.isInteger(event.index)||event.index<0||event.index>1||!ownerValid(event.remoteId)||!ownerValid(event.member)) return;
      job.memberSessions ??= [];
      if(job.memberSessions.some(step=>step.index===event.index))return;
      job.memberSessions.push({index:event.index,agent:event.member,sessionId:event.remoteId});
      this.write(job);
      return;
    }
    if (event.type === 'tool' && typeof event.id === 'string' && event.id.length > 0 && event.id.length <= 300) {
      const step=Number.isInteger(event.stage)&&job.stages?.[event.stage];
      if(step && step.id===event.id && ['connecting','running','returned'].includes(event.phase))step.phase=event.phase;
      if (runtime.tools.size >= 100 && !runtime.tools.has(event.id)) runtime.tools.delete(runtime.tools.keys().next().value);
      const tool = { ...runtime.tools.get(event.id), ...event };
      if (typeof tool.title === 'string' && tool.title.length > 1000) tool.title = null;
      try { if (JSON.stringify(tool.input).length > 16000) tool.input = null; } catch { tool.input = null; }
      runtime.tools.set(event.id, tool);
      this.addEvent(job, 'tool', `${tool.title || '工具'} · ${tool.status || '执行中'}`);
    } else if (event.type === 'message' && typeof event.text === 'string') {
      const text = this.sanitize(event.text); const remaining = 16000 - job.result.length;
      job.result += text.slice(0, Math.max(0,remaining)); if (text.length > remaining) job.resultTruncated = true;
    } else return; // Reasoning, raw stderr, and high-frequency usage are not task history.
    // The adapter may emit token updates; persist the final message at settlement.
    if (event.type === 'tool') this.publish(job);
  }
  onPermission(job, runtime, request) {
    const cancel = { cancelled: true };
    if (!runtime.acceptUpdates || runtime.controller.signal.aborted || request.sessionId !== job.externalSessionId || runtime.pending.size) return Promise.resolve(cancel);
    const tool = { ...runtime.tools.get(request.toolCallId), ...request.detail };
    const options = Array.isArray(request.options) && request.options.length <= 16 ? request.options.filter(o => o && typeof o.id === 'string' && o.id.length > 0 && o.id.length <= 300 && ['allow_once','reject_once'].includes(o.kind)).map(o => ({ id: o.id, kind: o.kind, label: String(o.label || o.kind).slice(0,100) })) : [];
    const detail = JSON.stringify({ title: tool.title, input: tool.input, locations: tool.locations });
    if (!tool.title || !tool.input || detail.length > 16000 || this.sanitize(detail) !== detail || !options.some(o => o.kind === 'reject_once') || new Set(options.map(o => o.id)).size !== options.length) {
      this.addEvent(job, 'approval_unavailable', '许可请求缺少完整、可安全展示的动作信息，未放行'); this.publish(job); return Promise.resolve(cancel);
    }
    const approval = { id: crypto.randomUUID(), version: job.version, attempt: job.attempt, toolCallId: request.toolCallId, title: tool.title, detail: JSON.parse(detail), options, expiresAt: new Date(Date.now()+this.approvalTimeoutMs).toISOString(), warning: '外部执行器的实际操作以其沙箱和审批为边界；这不提供 Lingbo 内置工具的备份或回滚保证。' };
    job.approval = approval; job.status = 'awaiting_approval'; this.publish(job);
    return new Promise(resolve => {
      const settle = decision => { clearTimeout(timer); runtime.pending.delete(approval.id); if (job.approval?.id === approval.id) { job.approval = null; if (job.status === 'awaiting_approval') job.status = 'running'; this.publish(job); } resolve(decision); };
      const timer = setTimeout(() => { this.addEvent(job, 'approval_expired', '许可请求已过期，未放行'); settle(cancel); }, this.approvalTimeoutMs); timer.unref?.();
      runtime.pending.set(approval.id, { approval, settle });
    });
  }
  approve(sessionId, { taskId, approvalId, version, optionId } = {}) {
    const job = this.find(sessionId, taskId), runtime = this.active.get(job.id), pending = runtime?.pending.get(approvalId);
    if (this.closing || job.status !== 'awaiting_approval' || job.version !== version || !pending || pending.approval.attempt !== job.attempt || Date.parse(pending.approval.expiresAt) <= Date.now()) throw new Error('许可请求已变化或过期');
    this.workspace(job);
    const option = pending.approval.options.find(o => o.id === optionId);
    if (!option) throw new Error('许可选项无效');
    this.addEvent(job, 'approval_decided', option.kind);
    pending.settle({ optionId: option.id }); return this.snapshot(job);
  }
  stop(job, runtime, intent) {
    if (runtime.stopIntent) return;
    runtime.stopIntent = intent; job.status = 'cancel_requested'; job.approval = null;
    this.publish(job); runtime.controller.abort();
    for (const pending of [...runtime.pending.values()]) pending.settle({ cancelled: true });
    runtime.cancel = Promise.resolve().then(() => runtime.runner?.cancel()).catch(() => { runtime.cancelFailed = true; });
  }
  control(sessionId, { taskId, action, version, request, reviewed = false } = {}) {
    const job = this.find(sessionId, taskId);
    if (action === 'progress') return this.snapshot(job);
    if (this.closing || version !== job.version) throw new Error('任务版本已变化或服务正在关闭');
    const runtime = this.active.get(job.id);
    if (action === 'cancel') {
      if (externalTerminal.has(job.status)) throw new Error('任务已经结束');
      if (runtime) this.stop(job, runtime, 'cancel');
      else { job.status = 'cancelled'; this.publish(job); }
    } else if (action === 'confirm_stopped') {
      if (runtime || !job.quarantined || !reviewed) throw new Error('请先在外部客户端确认原执行器已停止，并明确核对后解除隔离');
      job.runtimeStopped = true; job.quarantined = false; job.error = '已确认原执行器停止；结果仍需核对，不会自动续跑'; this.publish(job);
      this.quarantines.get(job.id)?.(); this.quarantines.delete(job.id); this.schedule(0);
    } else if (action === 'followup') {
      if (job.quarantined) throw new Error('请先确认原执行器已停止并解除目录隔离');
      if (runtime || !externalTerminal.has(job.status) || typeof request !== 'string' || !request.trim() || request.length > 8000) throw new Error('先等待执行器停止，再提交完整的新要求');
      if (job.uncertain && !reviewed) throw new Error('上次执行结果不确定，请先核对实际变化');
      if (!this.registry.get(job.executor).capabilities.resume && job.externalSessionId) throw new Error('执行器不支持恢复会话，请明确创建新任务');
      this.workspace(job); job.request = request.trim(); job.version++; job.status = 'queued'; job.sendState = 'not_sent'; job.uncertain = false; job.error = null; job.result = ''; job.resultTruncated = false; job.verification = null;
      this.publish(job); this.schedule(0);
    } else throw new Error('外部任务首版只支持查询、取消和核对后的跟进，不支持无损暂停或撤销');
    return this.snapshot(job);
  }
  async run(job, runtime) {
    let timeout;
    try {
      job.status = 'starting'; job.attempt++; job.error = null; job.runtimeStopped = false; this.publish(job);
      const adapter = this.registry.get(job.executor);
      runtime.runner = await adapter.open({ cwd: this.workspace(job), externalSessionId: job.externalSessionId, signal: runtime.controller.signal, onUpdate: event => this.onUpdate(job,runtime,event), onPermission: request => this.onPermission(job,runtime,request) });
      if (!runtime.runner || typeof runtime.runner.sessionId !== 'string' || !runtime.runner.sessionId || !['prompt','cancel','close'].every(key => typeof runtime.runner[key] === 'function')) throw new Error('Invalid executor contract');
      job.externalSessionId = runtime.runner.sessionId; this.publish(job);
      if (runtime.controller.signal.aborted) { await runtime.runner.cancel(); throw new Error('Stopped before send'); }
      this.workspace(job);
      // Write the uncertain-send marker BEFORE any prompt can reach the executor.
      job.sendState = 'unknown'; job.status = 'running'; this.publish(job);
      const answer = await Promise.race([runtime.runner.prompt(job.request), new Promise((_,reject) => { timeout = setTimeout(() => { runtime.timedOut = true; runtime.controller.abort(); reject(new Error('Executor timed out')); }, this.taskTimeoutMs); })]);
      clearTimeout(timeout); job.sendState = 'acknowledged'; job.stopReason = answer?.stopReason;
      if (runtime.stopIntent || answer?.stopReason === 'cancelled') job.status = runtime.stopIntent === 'shutdown' ? 'interrupted' : 'cancelled';
      else if (answer?.stopReason !== 'end_turn') { job.status = 'interrupted'; job.error = '执行器未正常结束，请核对外部会话'; }
      else {
        job.status = 'finished';
        try {
          const verification = await withinTime(Promise.resolve(this.verify(this.snapshot(job))),this.verificationTimeoutMs);
          job.verification = { ...verification, limitation: '只核对本次声明的证据；执行器轮次结束不等于任务成功，语义及业务结果仍需复核。' };
          if (verification?.verified === true) job.status = 'completed';
        } catch { job.verification = { verified: false }; job.error = '执行器已结束，但交付验收未通过或超时；请核对实际结果，不会自动重做'; }
      }
    } catch (error) {
      if (error.cleanupIncomplete && typeof error.cleanup === 'function') runtime.runner = { close: error.cleanup, cancel: error.cancel || (async () => {}) };
      job.uncertain = job.sendState === 'unknown' || !!error.cleanupIncomplete;
      job.status = runtime.stopIntent === 'cancel' ? 'cancelled' : job.uncertain || runtime.stopIntent === 'shutdown' ? 'interrupted' : 'failed';
      job.error = runtime.timedOut ? '外部执行超时；可能已有动作，请核对外部会话及文件' : runtime.stopIntent ? '已请求停止；此前已执行的动作不会撤销' : '外部执行未正常完成，请检查运行时、认证及任务记录；未自动重发';
    } finally {
      clearTimeout(timeout); runtime.acceptUpdates = false;
      for (const pending of [...runtime.pending.values()]) pending.settle({ cancelled: true }); job.approval = null;
      try { if (runtime.runner) { await withinTime(Promise.resolve(runtime.runner.close()), this.cleanupTimeoutMs); } runtime.stopped = true; job.runtimeStopped = true; }
      catch { job.status = 'interrupted'; job.uncertain = true; job.error = '执行器尚未确认停止，保留目录占用，禁止启动下一项外部任务'; }
      if (runtime.stopped && runtime.stopIntent) job.status = runtime.stopIntent === 'shutdown' ? 'interrupted' : 'cancelled';
      try { this.publish(job); } finally { if (runtime.stopped) { runtime.release(); this.active.delete(job.id); this.schedule(0); } }
    }
  }
  async close() {
    this.closing = true; clearTimeout(this.timer); this.timer = null;
    for (const job of this.jobs.values()) {
      if (job.status === 'queued') { job.status = 'interrupted'; job.error = '服务关闭，任务未发送；未自动续跑'; this.publish(job); }
      const runtime = this.active.get(job.id); if (runtime && !runtime.stopped) this.stop(job, runtime, 'shutdown');
    }
    await Promise.all([...this.active.values()].map(runtime => withinTime(runtime.done, this.cleanupTimeoutMs * 2, '外部执行器未确认退出')));
    if (this.active.size) throw new Error('外部执行器仍占用资源，请核对后再关闭');
  }
}
