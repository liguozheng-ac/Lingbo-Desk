import path from 'node:path';
import { bindingHash } from './core-approvals.mjs';

// Persist a bounded projection only. Raw tool arguments, paths, outputs and
// conversation IDs must never enter the trace or a desktop notification.
const supported = new Set(['read','write','team_members','team_read_messages',
  'team_send_message','team_task_create','team_task_update','team_task_list']);
const states = new Set(['pending','in_progress','completed','failed','cancelled']);
export function observeTool(job, member, callId, tool, at) {
  const name = String(tool.title || '').replace(/^(mcp\.aionui-team\.|mcp__aionui-team__)/, '');
  const kind = supported.has(name) ? name : 'other';
  const status = states.has(tool.status) ? tool.status : 'unknown';
  const key = bindingHash([member.conversation_id, callId]).slice(0,24);
  const trace = job.trace ||= [];
  const previous = trace.find(t => t.key === key);
  if (previous && previous.status === status && previous.kind === kind) return;
  const item = previous || { key, role: member.role, firstSeen: at };
  Object.assign(item, { kind, status, at });
  if ((kind === 'read' || kind === 'write') && typeof tool.input?.file_path === 'string') {
    const target = path.resolve(job.cwd, tool.input.file_path);
    const index = job.outputs.findIndex(n => path.join(job.cwd,n) === target);
    const source = job.inputs.findIndex(i => path.join(job.cwd,i.name) === target);
    item.target = index >= 0 ? '产物 ' + (index+1) : source >= 0 ? '资料 ' + (source+1) : '其他路径';
  }
  if (!previous) trace.push(item);
  // Two member maps hold at most 120 calls each. Keep stable records for
  // re-observed IDs without rotating the same old calls on every poll.
  if (trace.length > 240) trace.shift();
}

export function recordTransition(job, at) {
  const transitions = job.transitions ||= [];
  if (transitions.at(-1)?.status === job.status) return;
  transitions.push({status:job.status, at});
  if (transitions.length > 64) transitions.splice(3,1);
}

export function teamAlert(job) {
  if (job.status === 'running' && job.sendState === 'acknowledged' && job.runId &&
      job.transitions?.at(-2)?.status === 'starting') return 'accepted';
  if (job.status === 'awaiting_approval' && job.approvals.length) return 'review';
  if (job.status === 'completed' && job.verification?.verified && job.runtimeStopped) return 'delivered';
}
