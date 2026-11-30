const active = new Set(['queued', 'starting', 'running', 'awaiting_approval', 'cancel_requested', 'interrupted']);
export function approvalTime(expiresAt, now = Date.now()) {
  const remaining = Number.isFinite(expiresAt) ? Math.max(0, Math.ceil((expiresAt - now) / 1000)) : 0;
  return { remaining, expired: remaining === 0, urgent: remaining <= 30,
    text: remaining ? `剩余 ${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, '0')}` : '审批已过期，未放行；等待服务更新状态' };
}
export function teamWorkspaceState(jobs, selectedId, now = Date.now()) {
  const pending = jobs.flatMap(job => (job.approvals || []).map(approval => ({job, approval}))).filter(p => !approvalTime(p.approval.expiresAt, now).expired);
  const selected = jobs.find(j => j.id === selectedId);
  const expired = !!selected?.events?.some(e => e.title === '审批已过期，未放行') && !(selected?.approvals?.length) && selected.status !== 'completed';
  return { pending, target: pending.find(p => p.job.id === selectedId)?.job.id || pending[0]?.job.id,
    blocked: jobs.some(j => active.has(j.status)), expired };
}
