import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import { TeamTaskService } from '../executors/team-task-service.mjs';
import { WorkspaceCoordinator } from '../executors/workspace-coordinator.mjs';
import { createSecretRedactor } from '../../engine/src/runtime/diagnostic-privacy.js';
import { approvalContext } from '../executors/core-approvals.mjs';

class CoreFixture {
  constructor(){this.calls=[];this.active=true;this.completed=false;this.pending=[];this.messages={lead:[],worker:[]};}
  async listAssistants(){return [{id:'leader',enabled:true,team_selectable:!this.unavailable},{id:'worker',enabled:true,team_selectable:true}];}
  async createTeam(value){this.calls.push(['create',value]);if(this.dropCreate)throw Error('Response lost');return {id:'core-team',assistants:[{slot_id:'slot-lead',conversation_id:'lead',name:'Coordinator',role:'lead',assistant_id:'leader'},{slot_id:'slot-worker',conversation_id:'worker',name:'Reviewer',role:'teammate',assistant_id:'worker'}]};}
  async setTeamReadOnly(){this.calls.push(['read-only']);}async ensureTeam(){this.calls.push(['ensure']);}async attachMember(){this.calls.push(['attach']);}
  async sendTeamMessage(){this.calls.push(['send']);if(this.dropSend)throw Error('Response lost');return {run:{team_run_id:'run-1'}};}
  async teamState(){return {active_run:this.active?{team_run_id:'run-1'}:null,slot_work:[]};}
  async teamTasks(){return [{subject:'Synthetic task',status:this.completed?'completed':'in_progress'}];}
  async conversationMessages(id){return {items:this.messages[id]};}
  async confirmations(id){return id==='worker'?this.pending:[];}
  async confirm(id,callId,value){this.calls.push(['confirm',id,callId,value]);if(this.dropConfirm)throw Error('Reply lost');this.pending=[];if(this.onConfirm)this.onConfirm(value);}
  async stopTeam(){this.calls.push(['stop']);this.active=false;}async cancelRun(){this.calls.push(['cancel']);this.active=false;}
  disconnect(){}
}
function setup(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'lingbo-team-')),cwd=path.join(root,'files'),store=path.join(root,'ledger');fs.mkdirSync(cwd);fs.writeFileSync(path.join(cwd,'quote.txt'),'SYNTHETIC_SOURCE');const client=new CoreFixture(),coordinator=new WorkspaceCoordinator();let granted=true;const options={client,coordinator,recipe:{leaderId:'leader',workerId:'worker',leaderModel:'model',workerModel:'model'},authorizeWorkspace:()=>{if(!granted)throw Error('Revoked');return cwd;},sanitize:createSecretRedactor(),pollMs:60000};const service=new TeamTaskService(store,options);t.after(async()=>{await service.close().catch(()=>{});fs.rmSync(root,{recursive:true,force:true});});return {root,cwd,store,client,service,options,revoke:()=>{granted=false;}};}
const submit=f=>f.service.create('owner','request',{rootId:'grant',request:'Compare synthetic source',outputs:['report.md']});

const wordRequest = {rootId:'grant',request:'请交给团队生成 report.md 和 report.docx',outputs:['report.md','report.docx']};
test('a team must name both outputs, never request a native binary write',async t=>{
  const f=setup(t);
  for(const outputs of [['report.docx'],['other.md','report.docx'],['report.pdf']])
    assert.throws(()=>f.service.create('owner','invalid',{...wordRequest,outputs}),/同名/);
  const job=await started(f,f.service.create('owner','word',wordRequest));
  const input=permission(f);
  input.file_path=path.join(f.cwd,'report.docx');
  await f.service.poll(job);
  assert.equal(job.approvals[0].supported,false);
  assert.match(f.service.prompt(job),/Expected NEW files: report\.md\. No overwrites/);
});

for(const mode of ['ok','changed','existing','missing readback','source changed','wrong call','cancel during approval','cancel during render','revoked during render']){
  test('local Word delivery after exact team approval: '+mode,async t=>{
    const f=setup(t), job=await started(f,f.service.create('owner','word',wordRequest));
    const input=permission(f,'# 报价对比\n\n|项目|报价 A|报价 B|\n|---|---|---|\n|运费|30 CNY|500 JPY|\n\n来源：quote.txt');
    const target=path.join(f.cwd,'report.docx');
    await f.service.poll(job);
    const a=job.approvals[0];
    assert.match(a.title,/report\.md.*report\.docx/);
    assert.equal(fs.existsSync(target),false);
    f.client.onConfirm=()=>{
      fs.writeFileSync(input.file_path,mode==='changed'?'other':input.content);
      if(mode==='existing')fs.writeFileSync(target,'ORIGINAL');
      if(mode==='source changed')fs.writeFileSync(path.join(f.cwd,'quote.txt'),'changed source');
      const update=f.client.messages.worker[0].content.update;
      update.status='completed';
      if(mode==='wrong call')update.tool_call_id='other';
      if(mode!=='missing readback')f.client.messages.worker.push({content:{update:{tool_call_id:'read-1',title:'read',status:'completed',raw_input:{file_path:input.file_path}}}});
      f.client.active=false;f.client.completed=true;
    };
    let stopping;
    const cancel=()=>{stopping=f.service.cancel('owner',{taskId:job.id,version:1});};
    if(mode==='cancel during approval'){
      const confirm=f.client.onConfirm;
      f.client.onConfirm=()=>{confirm();cancel();};
    }
    if(mode.endsWith('during render')){
      const stop=f.client.stopTeam.bind(f.client);
      f.client.stopTeam=async()=>{
        await stop();
        f.client.stopTeam=stop;
        setImmediate(mode.startsWith('revoked')?f.revoke:cancel);
      };
    }
    await f.service.approve('owner',{taskId:job.id,approvalId:a.id,version:1,approved:true});
    for(let i=0;i<2;i++)await f.service.lock(job,()=>f.service.poll(job));
    await stopping;
    if(mode==='ok'){
      assert.equal(job.status,'completed');
      assert.equal(job.verification.artifacts.length,2);
      const doc=f.service.artifact('owner',job.id,'report.docx');
      assert.equal(doc.subarray(0,2).toString(),'PK');
      assert.ok(doc.includes(Buffer.from('word/document.xml')));
      assert.equal(fs.readFileSync(input.file_path,'utf8'),input.content);
    }else{
      assert.equal(job.status,mode.startsWith('cancel')?'cancelled':'finished');
      assert.notEqual(job.verification?.verified,true);
      if(mode==='existing')assert.equal(fs.readFileSync(target,'utf8'),'ORIGINAL');
      else assert.equal(fs.existsSync(target),false);
    }
  });
}
async function started(f,job){await new Promise(setImmediate);await f.service.locks.get(job.id);return f.service.jobs.get(job.id);}
function permission(f, content='SYNTHETIC_REPORT'){
 const input={file_path:path.join(f.cwd,'report.md'),content,sandbox_permissions:'workspace-write',justification:'Create one new declared output'};
 f.client.messages.worker=[{content:{update:{tool_call_id:'write-1',title:'write',status:'in_progress',raw_input:input}}}];
 f.client.pending=[{id:'write-1',call_id:'write-1',options:[{value:'allow-once'},{value:'reject-once'}]}];return input;
}
test('communication allowance uses the actual tool title, not server fields inside an arbitrary command',()=>{const pending={call_id:'one',options:[{value:'allow-once'},{value:'reject-once'}]},input={server:'aionui-team',tool:'team_send_message',arguments:{to:'worker',message:'Synthetic'}};const valid=approvalContext(pending,{title:'mcp.aionui-team.team_send_message',status:'in_progress',input},{},v=>v);assert.equal(valid.communication,true);assert.equal(valid.supported,true);const spoof=approvalContext(pending,{title:'shell',status:'in_progress',input},{},v=>v);assert.equal(spoof.supported,false);assert.notEqual(spoof.communication,true);});
test('team submission persists intent once, scopes ownership and cancellation before dispatch never creates a Core team',async t=>{const f=setup(t),a=submit(f),b=submit(f);assert.equal(a.id,b.id);assert.throws(()=>f.service.create('owner','request',{rootId:'grant',request:'Different',outputs:['report.md']}),/同一请求/);assert.throws(()=>f.service.find('other',a.id),/当前会话/);await f.service.cancel('owner',{taskId:a.id,version:1});assert.equal(f.client.calls.length,0);assert.equal(f.service.jobs.get(a.id).status,'cancelled');});
test('response loss before a team id or after prompt dispatch is not retried and keeps the directory occupied',async t=>{for(const point of ['dropCreate','dropSend']){const f=setup(t);f.client[point]=true;const job=await started(f,submit(f));assert.equal(job.status,'interrupted');assert.equal(job.runtimeStopped,false);assert.equal(f.service.leases.size,1);assert.equal(f.client.calls.filter(c=>c[0]==='create').length,1);assert.equal(submit(f).id,job.id);assert.throws(()=>f.service.create('owner','another',{rootId:'grant',request:'Next',outputs:['next.md']}),/等待核对/);}});
test('unavailable executors fail before creating a team and release the unsent directory',async t=>{const f=setup(t);f.client.unavailable=true;const job=await started(f,submit(f));assert.equal(job.status,'failed');assert.equal(job.runtimeStopped,true);assert.equal(f.service.leases.size,0);assert.equal(f.client.calls.length,0);assert.match(job.error,/登录及健康/);});
test('approval binds the displayed tool payload; changed content and revoked grants cannot be allowed',async t=>{const f=setup(t),job=await started(f,submit(f)),input=permission(f);await f.service.poll(job);const shown=job.approvals[0];assert.equal(shown.supported,true);input.content='CHANGED_CONTENT';await assert.rejects(f.service.approve('owner',{taskId:job.id,approvalId:shown.id,version:1,approved:true}),/动作或目标/);assert.equal(f.client.calls.filter(c=>c[0]==='confirm').length,0);await f.service.poll(job);const current=job.approvals[0];f.revoke();await assert.rejects(f.service.approve('owner',{taskId:job.id,approvalId:current.id,version:1,approved:true}),/Revoked/);});
test('unknown, redacted, outside, existing-file and terminal commands expose only rejection',async t=>{const f=setup(t),job=await started(f,submit(f));for(const make of [()=>{permission(f);f.client.messages.worker=[];},()=>{const input=permission(f);input.content='[REDACTED]';},()=>{permission(f).file_path=path.join(f.root,'outside.md');},()=>{permission(f);fs.writeFileSync(path.join(f.cwd,'report.md'),'EXISTING');},()=>{permission(f);f.client.messages.worker[0].content.update.title='terminal';}]){make();await f.service.poll(job);assert.equal(job.approvals[0].supported,false);if(fs.existsSync(path.join(f.cwd,'report.md')))fs.unlinkSync(path.join(f.cwd,'report.md'));}});
test('a lost approval acknowledgement cannot be automatically resent',async t=>{const f=setup(t),job=await started(f,submit(f));permission(f);await f.service.poll(job);f.client.dropConfirm=true;const a=job.approvals[0];await f.service.approve('owner',{taskId:job.id,approvalId:a.id,version:1,approved:true});assert.equal(job.status,'interrupted');assert.equal(Object.values(job.decisions)[0].state,'unknown');await f.service.poll(job);assert.equal(f.client.calls.filter(c=>c[0]==='confirm').length,1);});
test('runtime loss invalidates pending approvals and retains the unknown directory without replay',async t=>{const f=setup(t),job=await started(f,submit(f));permission(f);await f.service.poll(job);assert.equal(job.approvals.length,1);f.service.runtimeUnavailable();assert.equal(job.status,'interrupted');assert.equal(job.approvals.length,0);assert.equal(f.service.leases.size,1);await f.service.poll(job);assert.equal(f.client.calls.filter(c=>c[0]==='send').length,1);assert.equal(f.client.calls.filter(c=>c[0]==='confirm').length,0);});
test('team event snapshots coalesce unchanged polling and never contain file approval contents',async t=>{const f=setup(t),events=[];f.service.record=e=>events.push(e);const job=await started(f,submit(f));permission(f,'SENSITIVE_SYNTHETIC_BODY');await f.service.poll(job);const before=events.length;await f.service.poll(job);assert.equal(events.length,before);const event=events.at(-1);assert.equal(event.type,'team.snapshot');assert.equal(event.data.sessionId,'owner');assert.equal(event.data.pendingApprovals,1);assert.equal(JSON.stringify(events).includes('SENSITIVE_SYNTHETIC_BODY'),false);});
test('actual new-file write/read receipts and unchanged inputs are required for completion and download',async t=>{const f=setup(t),job=await started(f,submit(f)),input=permission(f);await f.service.poll(job);f.client.onConfirm=()=>{fs.writeFileSync(input.file_path,input.content);f.client.messages.worker[0].content.update.status='completed';f.client.messages.worker.push({content:{update:{tool_call_id:'read-1',title:'read',status:'completed',raw_input:{file_path:input.file_path}}}});f.client.active=false;f.client.completed=true;};const a=job.approvals[0];await f.service.approve('owner',{taskId:job.id,approvalId:a.id,version:1,approved:true});await f.service.poll(job);await f.service.poll(job);assert.equal(job.status,'completed');assert.equal(f.service.artifact('owner',job.id,'report.md').toString(),'SYNTHETIC_REPORT');fs.writeFileSync(input.file_path,'CHANGED');assert.throws(()=>f.service.artifact('owner',job.id,'report.md'),/变化/);assert.throws(()=>f.service.artifact('other',job.id,'report.md'),/当前会话/);assert.throws(()=>f.service.artifact('owner',job.id,'../quote.txt'),/文件名/);});
test('a model completion or an unproven existing file never passes delivery verification',async t=>{const f=setup(t),job=await started(f,submit(f));fs.writeFileSync(path.join(f.cwd,'report.md'),'UNPROVEN');f.client.active=false;f.client.completed=true;await f.service.poll(job);await f.service.poll(job);assert.equal(job.status,'finished');assert.equal(job.verification.verified,false);assert.equal(job.verification.artifacts.length,0);});
test('restart performs no Core calls or replay and requires explicit external stop review to free a directory',async t=>{const f=setup(t),job=await started(f,submit(f));const copy=path.join(f.root,'copy');fs.mkdirSync(copy);fs.copyFileSync(path.join(f.store,job.id+'.json'),path.join(copy,job.id+'.json'));const freshClient=new CoreFixture(),restored=new TeamTaskService(copy,{...f.options,client:freshClient,coordinator:new WorkspaceCoordinator()});t.after(()=>restored.close().catch(()=>{}));assert.equal(freshClient.calls.length,0);assert.equal(restored.jobs.get(job.id).status,'interrupted');await assert.rejects(restored.confirmStopped('owner',{taskId:job.id,version:1,reviewed:false}),/核对/);freshClient.active=false;await restored.confirmStopped('owner',{taskId:job.id,version:1,reviewed:true});assert.equal(restored.leases.size,0);assert.equal(freshClient.calls.filter(c=>c[0]==='send').length,0);});
