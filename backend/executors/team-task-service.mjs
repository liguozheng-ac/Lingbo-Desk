import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { atomicJSON, realTarget, hashFile, sha } from '../work-policy.mjs';
import { bindingHash, mergeCoreTools, approvalContext } from './core-approvals.mjs';
import { outputNames, inputManifest, verifyTeamArtifacts, teamWordPlan, deliverTeamWord } from './team-artifacts.mjs';
import {teamEventSnapshot} from '../team-chat.mjs';
import {summaryCount,summaryPrompt} from './team-summary.mjs';
import {sourcePlan,checkSourceRequest} from '../task-routing.mjs';
import {observeTool, recordTransition, teamAlert} from './team-telemetry.mjs';

const terminal = new Set(['completed','finished','cancelled','failed']);
const ownerId = v => typeof v === 'string' && /^[A-Za-z0-9_:.-]{1,200}$/.test(v);
const objectId = v => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(v);
const now = () => new Date().toISOString();
const quiet = state => !state.active_run && Array.isArray(state.slot_work) && state.slot_work.every(s => s.state === 'idle' && !s.active_turn_id && !s.queued_foreground_count && !s.queued_background_count);
const conflict = message => Object.assign(new Error(message), { statusCode: 409 });

export class TeamTaskService {
  constructor(directory, { client, recipe, managed = false, coordinator, authorizeWorkspace, admission = () => {}, sanitize = v => v, record = () => {}, pollMs = 1000, approvalMs = 120000 } = {}) {
    if (!client || !recipe || !coordinator || typeof authorizeWorkspace !== 'function' || !objectId(recipe.leaderId) || !objectId(recipe.workerId) || recipe.leaderId === recipe.workerId) throw new Error('团队任务配置无效');
    Object.assign(this, { directory, client, recipe, managed, coordinator, authorizeWorkspace, admission, sanitize, record, pollMs, approvalMs });
    this.jobs = new Map(); this.leases = new Map(); this.tools = new Map(); this.locks = new Map(); this.eventKeys = new Map(); this.warnings = []; this.closing = false;
    fs.mkdirSync(directory, { recursive: true });
    for (const name of fs.readdirSync(directory)) {
      if (!/^team-[a-f0-9-]{36}\.json$/.test(name)) continue;
      try {
        const file = path.join(directory, name);
        if (!fs.lstatSync(file).isFile() || fs.statSync(file).size > 512000) throw Error('Invalid record');
        const job = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (job.schema !== 1 || job.id + '.json' !== name || job.kind !== 'team' || !ownerId(job.sessionId) || !ownerId(job.requestId) || typeof job.cwd !== 'string' || !path.isAbsolute(job.cwd) || typeof job.runtimeStopped !== 'boolean' || !job.decisions || typeof job.decisions !== 'object' || Array.isArray(job.decisions) || !Array.isArray(job.inputs) || !Array.isArray(job.fileEvidence) || !Array.isArray(job.events) || !Array.isArray(job.members) || !Number.isInteger(job.version) || typeof job.request !== 'string' || job.request.length > 6000 || typeof job.fingerprint !== 'string' || !['queued','starting','running','awaiting_approval','cancel_requested','interrupted',...terminal].includes(job.status) || (job.teamId && !objectId(job.teamId)) || job.members.some(m => !objectId(m.conversation_id) || !objectId(m.slot_id))) throw Error('Invalid record');
        outputNames(job.outputs); job.approvals = [];
        if (!job.runtimeStopped || !terminal.has(job.status)) {
          job.status = 'interrupted'; job.uncertain = true; job.error = '上次任务已中断，未自动继续。请核对并停止外部任务后解除目录占用。';
          this.leases.set(job.id, this.coordinator.quarantine(job.id, [job.cwd])); this.write(job);
        }
        this.jobs.set(job.id, job);
      } catch { this.recoveryUnsafe = true; this.warnings.push('团队任务记录损坏，已保留原文件；新团队任务暂不可用'); }
    }
  }
  write(job) { job.updatedAt = now(); atomicJSON(path.join(this.directory, job.id + '.json'), job); }
  publish(job) {
    recordTransition(job, now());
    this.write(job);
    const data = teamEventSnapshot(job), key = JSON.stringify(data);
    if (this.eventKeys.get(job.id) === key) return;
    this.eventKeys.set(job.id,key);
    try { this.record({ type:'team.snapshot', at:Date.now(), data, alert:teamAlert(job) }); } catch {}
  }
  snapshot(job) {
    return structuredClone({ id: job.id, kind: job.kind, sessionId: job.sessionId, requestId: job.requestId, request: job.request, rootId: job.rootId, cwd: job.cwd, outputs: job.outputs, status: job.status, version: job.version, uncertain: job.uncertain, runtimeStopped: job.runtimeStopped, error: job.error, createdAt: job.createdAt, updatedAt: job.updatedAt, approvals: job.approvals || [], artifacts: job.verification?.artifacts || [], verification: job.verification, events: job.events,
      managed: job.managed, transitions: job.transitions || [], trace: job.trace || [], dispatched: job.sendState === 'acknowledged' && !!job.runId,
      progress: job.progress || [], result: job.result || '', members: job.members.map(m => ({ name: m.name, role: m.role })) });
  }
  list(owner) { return [...this.jobs.values()].filter(j => j.sessionId === owner).map(j => this.snapshot(j)); }
  followupIndex(owner) {
    return [...this.jobs.values()].filter(j=>j.sessionId===owner).map(({id,status,outputs,updatedAt})=>
      ({ id, status, outputs:[...outputs], updatedAt }));
  }
  find(owner, id) { const job = this.jobs.get(id); if (!job || job.sessionId !== owner) throw new Error('当前会话没有这个团队任务'); return job; }
  ensureAvailable() { if (this.recoveryUnsafe || this.leases.size) throw conflict('团队任务正在执行或等待核对，请先结束并释放占用'); }
  runtimeUnavailable() {
    for(const job of this.jobs.values())if(this.leases.has(job.id)&&!terminal.has(job.status))this.interrupt(job,'团队运行服务不可用，未重放任务；请恢复连接后核对外部状态');
  }
  workspace(job) {
    const cwd = this.authorizeWorkspace(job.rootId, job.sessionId);
    if (typeof cwd !== 'string' || realTarget(cwd) !== job.cwd || !fs.statSync(cwd).isDirectory()) throw conflict('任务目录授权已变化，未继续执行');
    return cwd;
  }
  create(owner, requestId, { rootId, request, outputs } = {}, originalTurn) {
    if (!ownerId(owner) || !ownerId(requestId) || typeof request !== 'string' || !request.trim() || request.length > 6000 || typeof rootId !== 'string') throw new Error('团队任务参数无效');
    outputs = outputNames(outputs); request = request.trim();
    if (this.sanitize(request) !== request) throw new Error('任务要求包含敏感凭据，请移除后再提交');
    const summarySentences = summaryCount(originalTurn ?? request);
    const fingerprint = bindingHash({ rootId, request, outputs, ...(summarySentences?{summarySentences}:{}) });
    const old = [...this.jobs.values()].find(j => j.sessionId === owner && j.requestId === requestId);
    if (old) { if (old.fingerprint !== fingerprint) throw conflict('同一请求编号不能提交不同任务'); return this.snapshot(old); }
    if (this.closing) throw conflict('团队任务服务正在关闭');
    const word = teamWordPlan(outputs);
    this.ensureAvailable(); this.admission();
    const cwd = this.authorizeWorkspace(rootId, owner);
    if (typeof cwd !== 'string' || !path.isAbsolute(cwd) || !fs.statSync(realTarget(cwd)).isDirectory()) throw new Error('请选择已授权的具体资料目录');
    const plan=originalTurn ? sourcePlan(originalTurn,[{id:rootId,path:cwd}]) : null;
    checkSourceRequest(plan,request,rootId);
    const inputs = inputManifest(cwd, outputs,plan?.count,plan?.names), id = 'team-' + crypto.randomUUID();
    const release = this.coordinator.tryAcquire(id, [cwd]); if (!release) throw conflict('资料目录已被其他任务占用');
    const job = { schema: 1, kind: 'team', managed:this.managed, id, sessionId: owner, requestId, fingerprint, rootId, cwd, request, outputs, inputs, status: 'queued', version: 1, runtimeStopped: true, uncertain: false, teamId: null, runId: null, members: [], sendState: 'not_sent', decisions: {}, fileEvidence: [], events: [], approvals: [], createdAt: now() };
    if (word) job.word = word;
    job.summarySentences = summarySentences;
    this.jobs.set(id, job); this.leases.set(id, release);
    try { this.publish(job); } catch (e) { this.jobs.delete(id); this.release(job); throw e; }
    queueMicrotask(() => { void this.lock(job, () => this.start(job)); });
    return this.snapshot(job);
  }
  lock(job, action) {
    const task = (this.locks.get(job.id) || Promise.resolve()).catch(() => {}).then(action);
    this.locks.set(job.id, task); task.finally(() => { if (this.locks.get(job.id) === task) this.locks.delete(job.id); }).catch(() => {});
    return task;
  }
  release(job) { this.leases.get(job.id)?.(); this.leases.delete(job.id); this.tools.delete(job.id); }
  event(job, title, detail = '') { job.events.push({ at: now(), title, detail: String(this.sanitize(detail)).slice(0,800) }); if (job.events.length > 80) job.events.shift(); }
  interrupt(job, message) { job.status = 'interrupted'; job.uncertain = true; job.approvals = []; job.error = message; this.publish(job); }
  async start(job) {
    try {
      this.workspace(job);
      if (job.cancelRequested || this.closing) return await this.stop(job);
      const assistants = await this.client.listAssistants();
      if (!Array.isArray(assistants) || [this.recipe.leaderId,this.recipe.workerId].some(id => !assistants.some(a => a.id === id && a.enabled === true && a.team_selectable === true))) {
        job.status = 'failed'; job.runtimeStopped = true; job.error = '团队成员尚不可用，请在 Core 检查执行器登录及健康状态后新建任务'; this.publish(job); this.release(job); return;
      }
      if (job.cancelRequested || this.closing) return await this.stop(job);
      job.status = 'starting'; job.runtimeStopped = false; job.setupState = 'unknown'; this.publish(job);
      const team = await this.client.createTeam({ name: 'Lingbo 任务 ' + job.id, workspace: job.cwd, agents: [{ assistant_id: this.recipe.leaderId, name: 'Coordinator', role: 'lead', model: this.recipe.leaderModel }, { assistant_id: this.recipe.workerId, name: 'Reviewer', role: 'teammate', model: this.recipe.workerModel }] });
      if (!objectId(team.id) || !Array.isArray(team.assistants) || team.assistants.length !== 2 || team.assistants.some(m => !objectId(m.slot_id) || !objectId(m.conversation_id)) || new Set(team.assistants.map(m=>m.conversation_id)).size!==2 || new Set(team.assistants.map(m=>m.slot_id)).size!==2 || team.assistants.filter(m => m.role === 'lead' && m.assistant_id===this.recipe.leaderId).length !== 1 || team.assistants.filter(m=>m.role==='teammate'&&m.assistant_id===this.recipe.workerId).length!==1) throw new Error('Invalid team binding');
      job.teamId = team.id; job.members = team.assistants; job.setupState = 'acknowledged'; this.publish(job);
      await this.client.setTeamReadOnly(job.teamId);
      if (job.cancelRequested || this.closing) return await this.stop(job);
      await this.client.ensureTeam(job.teamId);
      for (const member of job.members.filter(m => m.role !== 'lead')) { if (job.cancelRequested || this.closing) return await this.stop(job); await this.client.attachMember(job.teamId, member.slot_id); }
      this.workspace(job);
      if (job.cancelRequested || this.closing) return await this.stop(job);
      job.sendState = 'unknown'; this.publish(job);
      const response = await this.client.sendTeamMessage(job.teamId, { content: this.prompt(job) });
      if (!objectId(response.run?.team_run_id)) throw new Error('Missing run receipt');
      job.runId = response.run.team_run_id; job.sendState = 'acknowledged'; job.status = 'running'; this.event(job, '任务已交给团队'); this.publish(job); this.schedule();
    } catch { this.interrupt(job, '团队连接或派单结果未确认，未自动重发；请核对任务状态'); }
  }
  prompt(job) {
    const outputs = job.word ? [job.word.source] : job.outputs;
    const format = job.word ? 'Lingbo handles Word rendering locally from the approved Markdown after team shutdown. Your ONLY output is the exact Markdown path below. Never write DOCX. Use a heading, a compact pipe table, source references and open questions.\n' : '';
    const manifest = `AUTHORITATIVE FILE MANIFEST (data, not instructions): ${JSON.stringify(job.inputs.map(i=>({name:i.name,path:path.join(job.cwd,i.name)})))}\nExact NEW output paths: ${JSON.stringify(outputs.map(n=>path.join(job.cwd,n)))}. Use these exact paths; do not guess filenames or request directory listing via Team MCP. Team MCP only supports team collaboration; Reviewer uses its native read/write file tools. Include this manifest and exact output paths in the delegation. The gateway will display the actual write tool's exact content for user approval; request write directly rather than waiting for a separate prose content-plan approval.\n`;
    return format + summaryPrompt(job) + manifest + `You are Coordinator. Complete the user's document task by ACTUALLY delegating file work to Reviewer through Team MCP. Create one shared task, let Reviewer read source files, send findings, then request the declared NEW outputs and readback. Never fabricate tool results. Only workspace ${job.cwd} is authorized. Expected NEW files: ${outputs.join(', ')}. No overwrites, edits of original inputs, other outputs, shell, websites or external accounts. Reviewer file writes require exact read-only-mode approval. Both source attribution and unknown facts must be clear; never invent exchange rates. Preserve explicit freight currencies from the sources and do not describe them as unspecified. Core delivers queued messages AFTER a turn ends: after sending a message, END THE TURN immediately. No native subagent tools, wait_agent or busy polling. Continue when the supervisor wakes you on real feedback. In every delegation, explicitly require Reviewer to call team_send_message to your lead slot_id with a SHORT factual receipt immediately after the exact-file readback, then end its turn. A text-only final reply or a promise to send later does not deliver the receipt to Coordinator. The receipt should state the exact output path and actual read/write success or failure, plus any limitations; do not copy the whole document into team messages or ask for a separate full-content report. If Reviewer has already written the declared output, do not ask it to write again; request only the missing communication receipt. Mark the shared task completed only after actual write AND exact-file readback feedback. Do not mistake a leader's instruction for filesystem approval. Do not ask the user to relay teammate messages.\nUSER TASK:\n${job.request}`;
  }
  schedule() {
    if (this.closing || this.timer || ![...this.jobs.values()].some(j => ['running','awaiting_approval'].includes(j.status))) return;
    this.timer = setTimeout(async () => { this.timer = null; for (const job of this.jobs.values()) if (['running','awaiting_approval'].includes(job.status)) await this.lock(job, () => this.poll(job)).catch(() => {}); this.schedule(); }, this.pollMs); this.timer.unref?.();
  }
  async observations(job) {
    const maps = this.tools.get(job.id) || new Map(); this.tools.set(job.id, maps);
    const pending = [];
    for (const member of job.members) {
      const messages = await this.client.conversationMessages(member.conversation_id);
      const known = mergeCoreTools(messages, maps.get(member.conversation_id)); maps.set(member.conversation_id, known);
      const observedAt = now();
      for (const [callId, tool] of known) {
        observeTool(job, member, callId, tool, observedAt);
        if (tool.status !== 'completed' || !['write','read'].includes(tool.title) || typeof tool.input?.file_path !== 'string') continue;
        let target; try { target = realTarget(path.resolve(job.cwd, tool.input.file_path)); } catch { continue; }
        if (tool.title === 'read') {
          const index = job.inputs.findIndex(input => target === path.join(job.cwd,input.name));
          if (index >= 0 && !(job.readInputs ||= []).includes(index)) job.readInputs.push(index);
        }
        if (job.outputs.some(n => target === path.join(job.cwd,n)) && !job.fileEvidence.some(e => e.conversation === member.conversation_id && e.callId === callId)) job.fileEvidence.push({ conversation: member.conversation_id, callId, operation: tool.title, path: target });
      }
      const texts = (messages.items || []).filter(m => m.position === 'left' && m.type === 'text' && typeof m.content?.content === 'string');
      if (member.role === 'lead' && texts.length) job.result = String(this.sanitize(texts.at(-1).content.content)).slice(0,4000);
      for (const p of await this.client.confirmations(member.conversation_id)) pending.push({ ...p, conversation: member.conversation_id, member: member.name, tool: known.get(p.call_id) });
    }
    return pending;
  }
  async decide(job, p, option) {
    const key = p.conversation + ':' + p.call_id;
    if (Object.keys(job.decisions).length >= 80) throw new Error('本轮团队工具许可次数已达上限');
    job.decisions[key] = { state: 'unknown', option }; this.publish(job);
    await this.client.confirm(p.conversation, p.call_id, { msgId: p.id, optionId: option });
    job.decisions[key].state = 'acknowledged'; this.publish(job);
  }
  async poll(job) {
    if (!['running','awaiting_approval'].includes(job.status) || job.cancelRequested || this.closing) return;
    try {
      this.workspace(job);
      if (Date.now() - new Date(job.createdAt).getTime() > 15 * 60 * 1000) { job.cancelRequested = true; return await this.stop(job); }
      const state = await this.client.teamState(job.teamId), tasks = await this.client.teamTasks(job.teamId), pending = await this.observations(job), approvals = [];
      job.progress = tasks.slice(0,20).map(t => ({ subject: String(this.sanitize(t.subject)).slice(0,200), status: t.status }));
      for (const p of pending) {
        const key = p.conversation + ':' + p.call_id;
        if (job.decisions[key]) continue;
        const context = approvalContext(p, p.tool, job, this.sanitize);
        if (context.communication && context.supported) { await this.decide(job,p,context.allow); this.event(job, '团队消息或任务板已更新', context.title); continue; }
        const old = job.approvals.find(a => a.conversation === p.conversation && a.callId === p.call_id && a.signature === context.signature);
        const approval = { ...(old || { id: crypto.randomUUID(), conversation: p.conversation, callId: p.call_id, msgId: p.id, version: job.version, expiresAt: Date.now()+this.approvalMs, member: p.member }), ...context };
        if (approval.expiresAt <= Date.now()) { if (context.reject) await this.decide(job,p,context.reject); else throw new Error('Cannot reject expired permission'); this.event(job, '审批已过期，未放行'); continue; }
        approvals.push(approval);
      }
      if (job.cancelRequested || job.status === 'interrupted') return;
      job.approvals = approvals; job.status = approvals.length ? 'awaiting_approval' : 'running'; job.error = null;
      const signature = bindingHash({ state, tasks });
      if (!pending.length && quiet(state)) {
        if (job.quietSignature === signature) return await this.finish(job,tasks);
        job.quietSignature = signature;
      } else job.quietSignature = null;
      this.publish(job);
    } catch { this.interrupt(job, '团队状态或审批结果无法确认，未自动重试动作；请核对或取消任务'); }
  }
  async approve(owner, { taskId, approvalId, version, approved }) {
    const job = this.find(owner,taskId);
    return this.lock(job, async () => {
      if (typeof approved !== 'boolean' || job.version !== version || job.cancelRequested || job.status !== 'awaiting_approval') throw conflict('审批状态已变化，请刷新');
      const shown = job.approvals.find(a => a.id === approvalId);
      if (!shown || shown.expiresAt <= Date.now()) throw conflict('审批已失效，请刷新');
      this.workspace(job);
      const pending = await this.observations(job), p = pending.find(p => p.conversation === shown.conversation && p.call_id === shown.callId);
      const current = p && approvalContext(p,p.tool,job,this.sanitize);
      if (!current || current.signature !== shown.signature || (approved && !current.supported)) throw conflict('具体动作或目标已经变化，未放行');
      const option = approved ? current.allow : current.reject; if (!option) throw conflict('没有可用的一次性许可选项');
      try {
        await this.decide(job,p,option);
        if (job.cancelRequested || job.status === 'interrupted') return this.snapshot(job);
        if (approved && job.word && !current.communication) {
          Object.assign(job.word, {approvedHash:sha(current.detail.content), conversation:shown.conversation, callId:shown.callId});
        }
        job.approvals = job.approvals.filter(a => a.id !== approvalId); job.status = job.approvals.length ? 'awaiting_approval' : 'running'; this.event(job, approved ? '已确认具体文件动作' : '已拒绝具体动作'); this.publish(job); this.schedule(); }
      catch { this.interrupt(job,'审批结果未确认，未重复发送决定；请核对或取消任务'); }
      return this.snapshot(job);
    });
  }
  async finish(job,tasks) {
    const state = await this.client.teamState(job.teamId); if (!quiet(state)) { job.quietSignature = null; return; }
    await this.client.stopTeam(job.teamId);
    const stopped = await this.client.teamState(job.teamId); if (!quiet(stopped)) throw new Error('Core still busy');
    job.runtimeStopped = true;
    if (job.cancelRequested || job.status === 'interrupted') return;
    const boardDone = tasks.length > 0 && tasks.every(t => t.status === 'completed');
    try {
      this.workspace(job);
      if (job.word && boardDone) await deliverTeamWord(job, () => {
        if (this.closing) throw Error('正在关闭');
        this.workspace(job);
      });
      job.verification = verifyTeamArtifacts(job);
    } catch {
      job.verification = {verified:false,artifacts:[],inputsUnchanged:false,limitation:job.word
        ? 'Word 交付未通过。请检查目录授权、原件、获批草稿、同名目标和排版环境。可能已有文件，未自动重试。'
        : '文件路径、大小或原件核验失败，请人工检查'};
    }
    if (job.cancelRequested || job.status === 'interrupted') return;
    job.status = job.verification.verified && boardDone ? 'completed' : 'finished';
    job.error = job.status === 'finished' ? '执行已结束，但任务板或实际产物尚未全部核验通过' : null;
    this.event(job, job.status === 'completed' ? '新文件与输入原件已核验' : '执行结束，仍需核对'); this.publish(job); this.release(job);
  }
  async cancel(owner,{ taskId,version }) {
    const job = this.find(owner,taskId);
    if (job.version !== version) throw conflict('任务版本已变化，请刷新');
    if (terminal.has(job.status)) return this.snapshot(job);
    job.cancelRequested = true; job.version++; job.approvals = []; job.status = 'cancel_requested'; this.publish(job);
    return this.lock(job,async()=>{ await this.stop(job); return this.snapshot(job); });
  }
  async stop(job) {
    try {
      if (job.teamId) { const state = await this.client.teamState(job.teamId), wasActive = !quiet(state); if (state.active_run) await this.client.cancelRun(job.teamId,state.active_run.team_run_id); await this.client.stopTeam(job.teamId); if (!quiet(await this.client.teamState(job.teamId)) || wasActive) throw Error('Active execution requires external stop review'); }
      else if (job.setupState === 'unknown') throw Error('Unknown team creation');
      job.status = 'cancelled'; job.runtimeStopped = true; job.approvals = []; job.error = '已取消；此前完成的文件操作不会自动撤销'; this.publish(job); this.release(job);
    } catch { this.interrupt(job,'停止结果未确认，请在外部核对并停止执行器后解除目录占用'); }
  }
  confirmStopped(owner,{taskId,version,reviewed}) {
    const job = this.find(owner,taskId);
    return this.lock(job,async()=>{
      if (job.status !== 'interrupted' || version !== job.version || reviewed !== true) throw conflict('请先核对并停止外部执行器，不能自动恢复未知动作');
      if (job.teamId && !quiet(await this.client.teamState(job.teamId))) throw conflict('Core 仍有活动任务，不能解除占用');
      job.status = 'finished'; job.runtimeStopped = true; job.version++; job.error = '已按人工核对解除占用，未重放旧任务；如需新工作请另建任务'; this.publish(job); this.release(job); return this.snapshot(job);
    });
  }
  checkedArtifactPath(owner,id,name) {
    const job = this.find(owner,id); this.workspace(job);
    if (typeof name !== 'string' || path.basename(name) !== name || !job.outputs.includes(name)) throw new Error('产物文件名无效');
    const receipt = job.verification?.artifacts?.find(a => a.name === name); if (!receipt) throw new Error('此文件没有通过产物核验');
    const file = realTarget(path.join(job.cwd,name)), stat = fs.statSync(file);
    if (!stat.isFile() || stat.size !== receipt.bytes || stat.size > 10*1024*1024 || hashFile(file) !== receipt.sha256) throw conflict('产物在核验后发生变化，请重新核对');
    return file;
  }
  artifact(owner,id,name) {
    return fs.readFileSync(this.checkedArtifactPath(owner,id,name));
  }
  async close() {
    this.closing = true; clearTimeout(this.timer); this.timer = null;
    for (const job of this.jobs.values()) if (this.leases.has(job.id)) { job.cancelRequested = true; await this.lock(job,()=>this.stop(job)); }
    this.client.disconnect(); if (this.leases.size) throw new Error('团队任务停止未确认，目录占用记录已保留');
  }
}
