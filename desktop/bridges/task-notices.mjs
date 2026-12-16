/** Best-effort task announcements. The durable task status remains in the gateway. */
export function taskNoticeBusy({ sessionId, activeSessionId, sending, inputActive, inputPhase, activeTurns = [] }) {
  return activeSessionId !== sessionId || !!sending || !!inputActive
    // Capture releases its slot before buffered ASR and submission finish.
    || !!(inputPhase && inputPhase !== 'settled')
    || activeTurns.some(turn => turn.sessionId === sessionId)
}

export function createTaskNoticeQueue({ isBusy, deliver, onError = () => {}, timers = globalThis, intervalMs = 100, limit = 100 }) {
  const pending = new Map()
  let timer, running = false, disposed = false
  function schedule() {
    if (disposed || running || timer !== undefined || !pending.size) return
    timer = timers.setTimeout(pump, intervalMs)
    timer?.unref?.()
  }
  async function pump() {
    timer = undefined
    if (disposed || running) return
    const entry = [...pending.entries()].find(([, item]) => !isBusy(item.sessionId))
    if (!entry) { schedule(); return }
    const [key, item] = entry
    pending.delete(key)
    running = true
    try { await deliver(item.sessionId, item.notice, key) }
    catch (error) { onError(error) }
    finally { running = false; schedule() }
  }
  return {
    enqueue(key, sessionId, notice) {
      if (disposed) return
      // Only the latest pending status for the same task needs to be spoken.
      pending.delete(key)
      pending.set(key, { sessionId, notice })
      while (pending.size > limit) pending.delete(pending.keys().next().value)
      schedule()
    },
    discard(key, matches = () => true) {
      const item = pending.get(key)
      if (item && matches(item.notice)) pending.delete(key)
    },
    close() {
      disposed = true
      if (timer !== undefined) timers.clearTimeout(timer)
      timer = undefined
      pending.clear()
    },
  }
}

// An approval can change without the task version changing. Never attach its
// identity to the spoken prompt or use a session-wide stop.
export function approvalRef(task) {
  if (task.status !== 'awaiting_approval') return
  const revision = task.id.startsWith('team-')
    ? task.pendingApprovals > 0 && task.approvalRevision
    : task.approval?.id
  if (revision) return `approval:${task.id}:${revision}`
}

export function createApprovalTurns({ queue, interrupt, current, nextId = () => crypto.randomUUID() }) {
  const turns = new Map()
  function matching(turn) {
    const item = turns.get(turn.turnId)
    return item?.sessionId === turn.sessionId ? item : undefined
  }
  return {
    update(key, task) {
      const ref = approvalRef(task)
      queue.discard(key, notice => !!notice.approval && notice.approval !== ref)
      for (const item of turns.values()) {
        if (item.key !== key || item.sessionId !== task.sessionId || item.expired || item.ref === ref) continue
        item.expired = true
        interrupt({ sessionId: item.sessionId, turnId: item.turnId })
      }
      return ref
    },
    bind(key, sessionId, notice) {
      if (!notice.approval) return notice
      const turnId = nextId()
      turns.set(turnId, { key, sessionId, turnId, ref: notice.approval, expired: false })
      // Keep the binding past chat completion while speech may still be playing.
      if (turns.size > 128) turns.delete(turns.keys().next().value)
      return { ...notice, messageId: turnId }
    },
    header(turn) {
      const item = matching(turn)
      return item?.expired ? 'approval:expired' : item?.ref
    },
    async canPlay(turn, signal) {
      const item = matching(turn)
      if (!item) return true
      if (item.expired) return false
      try {
        return await current(item.sessionId, item.ref, signal) && !item.expired
      } catch { return false }
    },
  }
}
