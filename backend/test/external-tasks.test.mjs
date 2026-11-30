import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ExecutorRegistry } from '../executors/registry.mjs';
import { WorkspaceCoordinator } from '../executors/workspace-coordinator.mjs';
import { ExternalTaskService } from '../executors/task-service.mjs';

const deferred = () => { let resolve,reject; const promise = new Promise((a,b) => { resolve=a;reject=b; }); return {promise,resolve,reject}; };
async function wait(predicate) { const end=Date.now()+3000; while(!predicate()) { if(Date.now()>end) throw new Error('Synthetic executor condition timed out'); await new Promise(r=>setTimeout(r,5)); } }
function fixture(t, options={}) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lingbo-external-')),cwd=path.join(root,'workspace'),directory=path.join(root,'tasks');fs.mkdirSync(cwd);
  const calls=[],instances=[];let authorized=true;
  const registry=new ExecutorRegistry().register({id:'synthetic',label:'Synthetic fixture',capabilities:{cancel:true,resume:true,approvals:true},open:async hooks=>{
    calls.push('open');const reply=deferred();
    const runner={sessionId:hooks.externalSessionId||'session-'+instances.length,prompt(text){calls.push(text);return reply.promise;},async cancel(){calls.push('cancel');reply.resolve({stopReason:'cancelled'});},async close(){calls.push('close');}};
    instances.push({hooks,runner,reply});return runner;
  }});
  const coordinator=new WorkspaceCoordinator();
  const service=new ExternalTaskService(directory,{registry,coordinator,authorizeWorkspace:()=>{if(!authorized)throw new Error('Revoked');return cwd;},retryMs:5,cleanupTimeoutMs:40,approvalTimeoutMs:100,taskTimeoutMs:2000,...options});
  const create=(owner='owner',key='request',extra={})=>service.create(owner,key,{executor:'synthetic',rootId:'root',request:'Read synthetic fixture',...extra});
  t.after(async()=>{for(const i of instances)i.reply.resolve({stopReason:'cancelled'});for(const j of service.jobs.values()){const r=service.active.get(j.id);if(r){if(r.runner)r.runner.close=async()=>{};r.stopped=true;r.release();service.active.delete(j.id);}}await service.close();fs.rmSync(root,{recursive:true,force:true});});
  return {root,cwd,directory,registry,coordinator,service,instances,calls,create,revoke(){authorized=false;}};
}

test('directory coordinator counts all leases, blocks parent/child overlap and releases idempotently',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lingbo-leases-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const coordinator=new WorkspaceCoordinator({limit:2}),a=coordinator.tryAcquire('internal',[path.join(root,'a')]);
  assert.equal(coordinator.tryAcquire('external',[path.join(root,'a','child')]),null);
  const b=coordinator.tryAcquire('other',[path.join(root,'b')]);assert.equal(coordinator.active,2);assert.equal(coordinator.tryAcquire('third',[path.join(root,'c')]),null);
  a();a();assert.equal(coordinator.active,1);assert.ok(coordinator.tryAcquire('external',[path.join(root,'a','child')]));b();
});

test('creation is owner-scoped and idempotent, rejects conflicting retry, and cancellation before send never opens a process',async t=>{
  const f=fixture(t),first=f.create();assert.equal(f.create().id,first.id);
  assert.throws(()=>f.create('owner','request',{request:'different'}),/不同要求/);
  assert.throws(()=>f.service.find('another-owner',first.id),/当前会话/);
  f.service.control('owner',{taskId:first.id,version:1,action:'cancel'});
  await new Promise(r=>setTimeout(r,15));assert.equal(f.instances.length,0);assert.equal(f.service.find('owner',first.id).sendState,'not_sent');
});

test('end_turn alone remains unverified, ignores other-session output, and bounds retained message history',async t=>{
  const f=fixture(t),j=f.create();await wait(()=>f.instances.length===1);const i=f.instances[0];await wait(()=>f.calls.includes('Read synthetic fixture'));
  i.hooks.onUpdate({sessionId:'foreign',type:'message',text:'must not enter'});
  i.hooks.onUpdate({sessionId:i.runner.sessionId,type:'message',text:'x'.repeat(20000)});
  i.reply.resolve({stopReason:'end_turn'});await wait(()=>!f.service.active.size);
  const job=f.service.find('owner',j.id);assert.equal(job.status,'finished');assert.equal(job.result.length,16000);assert.equal(job.resultTruncated,true);assert.equal(job.sendState,'acknowledged');assert.equal(job.verification.verified,false);assert.equal(f.coordinator.active,0);
});

test('id-only approval joins its previous tool event, binds version/option, excludes permanent grants and rejects stale clicks',async t=>{
  const f=fixture(t),j=f.create();await wait(()=>f.instances.length===1);const i=f.instances[0];await wait(()=>f.service.find('owner',j.id).status==='running');
  i.hooks.onUpdate({sessionId:i.runner.sessionId,type:'tool',id:'tool-1',title:'write',status:'in_progress',input:{file_path:'synthetic.txt',content:'test'}});
  const pending=i.hooks.onPermission({sessionId:i.runner.sessionId,toolCallId:'tool-1',options:[{id:'allow',kind:'allow_once'},{id:'always',kind:'allow_always'},{id:'reject',kind:'reject_once'}]});
  const a=f.service.find('owner',j.id).approval;assert.equal(a.detail.input.file_path,'synthetic.txt');assert.deepEqual(a.options.map(x=>x.id),['allow','reject']);
  assert.throws(()=>f.service.approve('owner',{taskId:j.id,approvalId:a.id,version:2,optionId:'allow'}),/变化/);
  assert.throws(()=>f.service.approve('owner',{taskId:j.id,approvalId:a.id,version:1,optionId:'always'}),/无效/);
  f.service.approve('owner',{taskId:j.id,approvalId:a.id,version:1,optionId:'reject'});assert.deepEqual(await pending,{optionId:'reject'});
  assert.throws(()=>f.service.approve('owner',{taskId:j.id,approvalId:a.id,version:1,optionId:'allow'}),/变化/);
  i.reply.resolve({stopReason:'end_turn'});await wait(()=>!f.service.active.size);assert.equal(f.service.find('owner',j.id).status,'finished');
});

test('unknown or redacted approval context fails closed; cancellation releases a pending permission without allowing it',async t=>{
  const f=fixture(t),j=f.create();await wait(()=>f.instances.length===1);const i=f.instances[0];await wait(()=>f.service.find('owner',j.id).status==='running');
  const opts=[{id:'yes',kind:'allow_once'},{id:'no',kind:'reject_once'}];
  assert.deepEqual(await i.hooks.onPermission({sessionId:i.runner.sessionId,toolCallId:'missing',options:opts}),{cancelled:true});
  i.hooks.onUpdate({sessionId:i.runner.sessionId,type:'tool',id:'secret',title:'write',input:{content:'Bearer synthetic-secret'}});
  assert.deepEqual(await i.hooks.onPermission({sessionId:i.runner.sessionId,toolCallId:'secret',options:opts}),{cancelled:true});
  i.hooks.onUpdate({sessionId:i.runner.sessionId,type:'tool',id:'real',title:'write',input:{content:'synthetic'}});
  const pending=i.hooks.onPermission({sessionId:i.runner.sessionId,toolCallId:'real',options:opts});
  f.service.control('owner',{taskId:j.id,version:1,action:'cancel'});assert.deepEqual(await pending,{cancelled:true});
  await wait(()=>!f.service.active.size);assert.equal(f.service.find('owner',j.id).status,'cancelled');assert.equal(f.coordinator.active,0);
});

test('expired permission cannot be approved and a revoked workspace cannot accept permission',async t=>{
  const f=fixture(t,{approvalTimeoutMs:20}),j=f.create();await wait(()=>f.instances.length===1);const i=f.instances[0];await wait(()=>f.service.find('owner',j.id).status==='running');
  i.hooks.onUpdate({sessionId:i.runner.sessionId,type:'tool',id:'tool',title:'write',input:{file_path:'synthetic.txt'}});
  const permission=()=>i.hooks.onPermission({sessionId:i.runner.sessionId,toolCallId:'tool',options:[{id:'yes',kind:'allow_once'},{id:'no',kind:'reject_once'}]});
  const expired=permission(),a=f.service.find('owner',j.id).approval;
  await new Promise(r=>setTimeout(r,30));assert.deepEqual(await expired,{cancelled:true});assert.throws(()=>f.service.approve('owner',{taskId:j.id,approvalId:a.id,version:1,optionId:'yes'}));
  const next=permission(),b=f.service.find('owner',j.id).approval;f.revoke();assert.throws(()=>f.service.approve('owner',{taskId:j.id,approvalId:b.id,version:1,optionId:'yes'}),/Revoked/);
  await new Promise(r=>setTimeout(r,30));await next;i.reply.resolve({stopReason:'end_turn'});await wait(()=>!f.service.active.size);
});

test('response loss leaves uncertain state and restart never replays; followup requires explicit review',async t=>{
  const f=fixture(t),j=f.create();await wait(()=>f.instances.length===1);await wait(()=>f.service.find('owner',j.id).sendState==='unknown');
  f.instances[0].reply.reject(new Error('Synthetic transport disconnect'));
  await wait(()=>!f.service.active.size);assert.equal(f.service.find('owner',j.id).status,'interrupted');assert.equal(f.service.find('owner',j.id).uncertain,true);
  const recovered=new ExternalTaskService(f.directory,{registry:f.registry,coordinator:f.coordinator,authorizeWorkspace:()=>f.cwd});
  assert.equal(recovered.find('owner',j.id).uncertain,true);assert.equal(recovered.active.size,0);
  assert.throws(()=>recovered.control('owner',{taskId:j.id,version:1,action:'followup',request:'Check current files'}),/核对/);await recovered.close();
});

test('executor must close before next external task starts; failed cleanup keeps its lease',async t=>{
  const f=fixture(t),first=f.create(),second=f.create('owner','second');await wait(()=>f.instances.length===1);const i=f.instances[0],closing=deferred();i.runner.close=()=>closing.promise;
  i.reply.resolve({stopReason:'end_turn'});await wait(()=>f.service.find('owner',first.id).status==='interrupted');
  assert.equal(f.instances.length,1);assert.equal(f.service.find('owner',second.id).status,'queued');assert.equal(f.coordinator.active,1);assert.equal(f.service.active.size,1);
  assert.throws(()=>f.service.control('owner',{taskId:first.id,version:1,action:'followup',request:'Do not overlap'}),/停止/);closing.resolve();
});

test('revoking queued workspace prevents launch and restart marks unsent queued jobs interrupted',async t=>{
  const f=fixture(t),j=f.create();clearTimeout(f.service.timer);f.service.timer=null;
  const recovered=new ExternalTaskService(f.directory,{registry:f.registry,coordinator:f.coordinator,authorizeWorkspace:()=>f.cwd});
  assert.equal(recovered.find('owner',j.id).status,'interrupted');assert.equal(recovered.find('owner',j.id).uncertain,false);assert.equal(f.instances.length,0);await recovered.close();
  f.revoke();f.service.pump();assert.equal(f.service.find('owner',j.id).status,'failed');assert.equal(f.instances.length,0);
});

test('verification failure keeps acknowledged completion separate from execution failure and never replays',async t=>{
  const f=fixture(t,{verify:async()=>{throw new Error('Synthetic output check failed');}}),j=f.create();await wait(()=>f.instances.length===1);f.instances[0].reply.resolve({stopReason:'end_turn'});await wait(()=>!f.service.active.size);
  const saved=f.service.find('owner',j.id);assert.equal(saved.status,'finished');assert.equal(saved.sendState,'acknowledged');assert.equal(saved.verification.verified,false);assert.match(saved.error,/验收/);assert.equal(f.instances.length,1);
});

test('task timeout closes its runtime before releasing resources and records possible effects as uncertain',async t=>{
  const f=fixture(t,{taskTimeoutMs:25}),j=f.create();await wait(()=>f.instances.length===1);await wait(()=>!f.service.active.size);
  const saved=f.service.find('owner',j.id);assert.equal(saved.status,'interrupted');assert.equal(saved.uncertain,true);assert.match(saved.error,/超时/);assert.equal(f.coordinator.active,0);assert.ok(f.calls.includes('close'));
});

test('shutdown while prompt is active settles to interrupted, with no queued prompt dispatched',async t=>{
  const f=fixture(t),first=f.create(),second=f.create('owner','second');await wait(()=>f.instances.length===1);await wait(()=>f.service.find('owner',first.id).status==='running');
  await f.service.close();assert.equal(f.service.find('owner',first.id).status,'interrupted');assert.equal(f.service.find('owner',second.id).status,'interrupted');assert.equal(f.calls.filter(x=>x==='Read synthetic fixture').length,1);assert.equal(f.coordinator.active,0);
});

test('restart quarantines a possibly running executor directory until explicit stop confirmation, without replay',async t=>{
  const f=fixture(t),j=f.create();clearTimeout(f.service.timer);f.service.timer=null;
  const saved=f.service.find('owner',j.id);Object.assign(saved,{status:'running',sendState:'unknown',runtimeStopped:false,externalSessionId:'old-session'});f.service.write(saved);
  const coordinator=new WorkspaceCoordinator(),recovered=new ExternalTaskService(f.directory,{registry:f.registry,coordinator,authorizeWorkspace:()=>f.cwd});
  assert.equal(recovered.find('owner',j.id).quarantined,true);assert.equal(coordinator.quarantined,1);assert.equal(coordinator.tryAcquire('new-writer',[f.cwd]),null);assert.equal(f.instances.length,0);
  assert.throws(()=>recovered.control('owner',{taskId:j.id,action:'followup',version:1,request:'New task',reviewed:true}),/隔离/);
  assert.throws(()=>recovered.control('owner',{taskId:j.id,action:'confirm_stopped',version:1}),/确认原执行器/);
  recovered.control('owner',{taskId:j.id,action:'confirm_stopped',version:1,reviewed:true});assert.equal(coordinator.quarantined,0);assert.equal(recovered.find('owner',j.id).status,'interrupted');assert.equal(f.instances.length,0);await recovered.close();
});

test('an adapter open failure with unconfirmed cleanup keeps its owned lease even before prompt submission',async t=>{
  const f=fixture(t);f.registry.register({id:'startup-failure',label:'Synthetic startup failure',open:async()=>{throw Object.assign(new Error('Synthetic cleanup failure'),{cleanupIncomplete:true,cleanup:async()=>{throw new Error('Still running');}});}});
  const j=f.create('owner','bad-start',{executor:'startup-failure'});await wait(()=>f.service.find('owner',j.id).status==='interrupted');
  assert.equal(f.service.find('owner',j.id).sendState,'not_sent');assert.equal(f.service.find('owner',j.id).runtimeStopped,false);assert.equal(f.service.active.size,1);assert.equal(f.coordinator.active,1);
});
