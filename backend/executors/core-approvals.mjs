import { checkTeamQuote, teamWordPlan } from './team-artifacts.mjs';
import { summaryIssue } from './team-summary.mjs';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { realTarget, within } from '../work-policy.mjs';

const teamTools = new Set(['team_members','team_read_messages','team_send_message','team_task_create','team_task_update','team_task_list']);
export const bindingHash = value => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function mergeCoreTools(messages, known = new Map()) {
  for (const message of messages?.items || []) {
    const u = message.content?.update;
    if (!u || typeof u.tool_call_id !== 'string') continue;
    const old = known.get(u.tool_call_id) || {};
    const tool = { ...old, ...(u.title ? { title: u.title } : {}), ...(u.raw_input !== undefined ? { input: u.raw_input } : {}), ...(u.status ? { status: u.status } : {}) };
    if (JSON.stringify(tool).length <= 40000) known.set(u.tool_call_id, tool);
    if (known.size > 120) known.delete(known.keys().next().value);
  }
  return known;
}
export function approvalContext(pending, tool, job, sanitize) {
  const options = (pending.options || []).filter(o => typeof o.value === 'string').map(o => o.value);
  const allow = options.find(o => ['allow_once','allow-once'].includes(o));
  const reject = options.find(o => ['reject_once','reject-once','cancel'].includes(o));
  let raw, safe;
  try { raw = JSON.stringify({ title: tool?.title, input: tool?.input }); safe = JSON.stringify(sanitize(JSON.parse(raw))); } catch {}
  const complete = raw && raw.length <= 32000 && !raw.includes('[REDACTED]') && raw === safe && ['in_progress','pending'].includes(tool?.status) && tool?.title && tool?.input && typeof tool.input === 'object' && !Array.isArray(tool.input) && reject;
  const signature = bindingHash({ call: pending.call_id, options, tool: safe || null, outputs:job.outputs });
  if (!complete) return { signature, allow, reject, supported: false, reason: '动作上下文缺失、过大或包含敏感信息，不能放行' };
  const title = tool.title, input = tool.input;
  const match = /^(?:mcp\.aionui-team\.|mcp__aionui-team__)(team_[a-z_]+)$/.exec(title);
  const teamTool = match?.[1];
  if (teamTools.has(teamTool)) return { signature, allow, reject, supported: !!allow, communication: true, title: teamTool, detail: sanitize(input) };
  if (title !== 'write' || typeof input.file_path !== 'string' || typeof input.content !== 'string' || input.sandbox_permissions !== 'workspace-write' || Object.keys(input).some(k => !['file_path','content','sandbox_permissions','justification'].includes(k))) return { signature, allow, reject, supported: false, reason: '当前团队入口只批准声明产物的新建文件，不开放终端或未知工具动作' };
  let target;
  try { target = realTarget(path.resolve(job.cwd, input.file_path)); } catch { return { signature, allow, reject, supported: false, reason: '文件目标含链接或目录状态已变化' }; }
  const declared = job.outputs.some(name => target === path.join(job.cwd, name));
  if (!within(job.cwd, target) || !declared || fs.existsSync(target)) return { signature, allow, reject, supported: false, reason: '目标未声明、已存在或不在工作目录内，不能覆盖原件' };
  if (!/\.(md|txt|csv)$/i.test(target)) return {signature,reject,supported:false,reason:'团队工具只能直接写入文本，Word 由 Lingbo 本地生成'};
  const word = teamWordPlan(job.outputs);
  if (word && (sanitize(word.output)!==word.output || sanitize(word.source)!==word.source))
    return {signature,reject,supported:false,reason:'请移除文件名中的敏感信息'};
  if (word && (!job.word || job.word.output !== word.output || job.word.source !== word.source ||
      fs.existsSync(path.join(job.cwd,word.output)) || !input.content.trim()))
    return {signature,reject,supported:false,reason:'Word 目标已存在、声明已变化或草稿为空'};
  const conflict=checkTeamQuote(job,target,input.content);
  if(conflict)return {signature,reject,supported:false,title:'报价核对未通过',reason:conflict};
  const issue=summaryIssue(job,path.basename(target),input.content);
  if(issue)return {signature,reject,supported:false,title:'日语摘要未通过要求核验',reason:issue,target,detail:sanitize(input)};
  const action = word ? '新建 ' + word.source + ' 并由 Lingbo 将同一正文排版为 ' + word.output + '（共两个新文件）' : '新建文件';
  return { signature, allow, reject, supported: !!allow, communication: false, title: action, target, detail: sanitize(input) };
}
