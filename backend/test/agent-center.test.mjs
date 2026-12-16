import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import {AgentCenter} from '../executors/agent-center.mjs';
import {findAdapter,presets,parseAgentRequest} from '../executors/agent-catalog.mjs';
import {WorkspaceCoordinator} from '../executors/workspace-coordinator.mjs';

const fixture=path.resolve(import.meta.dirname,'../test-support/acp-fixture.mjs');
const discover=(_,spec)=>({command:process.execPath,args:[fixture,'normal'],location:spec.id,fingerprint:spec.id});
async function setup(t,options={}){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lingbo-agents-'));
  const center=new AgentCenter(root,{discover,diagnosticsDirectory:path.join(root,'logs'),...options});
  t.after(async()=>{await center.close();fs.rmSync(root,{recursive:true,force:true,maxRetries:5});});
  return center;
}
const config=(c,action,data)=>c.configure({revision:c.config.revision,action,...data});
async function enable(c,id,voice=true){
  await config(c,'probe',{id,location:id,confirm:true});
  await config(c,'configure',{id,enabled:true,voice});
}
async function done(c,owner='a'){
  for(let i=0;i<160;i++){
    const j=c.snapshot(owner).jobs[0];
    if(j?.runtimeStopped&&!['starting','queued','running'].includes(j.status))return j;
    await delay(50);
  }
  throw Error('no terminal result');
}
test('built-in catalog and voice grammar preserve legacy file teams and ordinary mentions',()=>{
  for(const text of ['我在用 Gemini','请不要让Claude开始','让Codex和Harness协作','交给Codex写报价.md','让GeminiOther发邮件','不要派给Gemini'])assert.equal(parseAgentRequest(text,presets),undefined);
  assert.equal(parseAgentRequest('请让 Claude Code 帮我检查',presets).target,'claude');
  assert.equal(parseAgentRequest('请让Codex单独分析计划',presets).target,'codex');
  assert.equal(parseAgentRequest('让Gemini和Claude帮忙',presets).action,'clarify');
});
test('no program, no test, no voice opt-in or a changed binary cannot dispatch',async t=>{
  let rev='a';
  const c=await setup(t,{discover:(_,spec)=>spec.id==='claude'?{...discover(_,spec),fingerprint:rev}:null});
  assert.match(c.voice('a','1','让Gemini给个建议'),/未测试/);
  await assert.rejects(config(c,'configure',{id:'claude',enabled:true}));
  await assert.rejects(config(c,'probe',{id:'claude',location:'override',confirm:true}));
  await assert.rejects(config(c,'add',{id:'../a',label:'Review'}));
  await assert.rejects(config(c,'team',{label:'团队甲',members:['claude','claude']}));
  await enable(c,'claude',false);
  assert.match(c.voice('a','1','让Claude帮忙'),/未允许/);
  rev='b';assert.equal(c.snapshot('a').agents.find(a=>a.id==='claude').enabled,false);
  assert.throws(()=>c.submit('a','id',{target:'claude',request:'test'}));
  assert.equal(c.snapshot('a').jobs.length,0);
});
test('real ACP fixture pair: registered, opted in, voice submit bound to one owner + turn, result survives restart',async t=>{
  const c=await setup(t);
  await config(c,'team',{label:'产品评审组',members:['claude','gemini']});
  assert.equal(c.snapshot('a').teams[0].enabled,false);
  for(const id of ['claude','gemini'])await enable(c,id);
  assert.match(c.voice('a','1','让产品评审组，检查文案'),/排队/);
  c.voice('a','1','让产品评审组，检查文案');
  assert.equal(c.snapshot('a').jobs.length,1);
  assert.equal(c.snapshot('b').jobs.length,0);
  const job=await done(c);
  assert.equal(job.status,'finished',JSON.stringify(job));
  assert.equal(job.result,'SYNTHETIC_ACP_OK');
  assert.equal('memberSessions' in job,false);
  assert.deepEqual(job.stages.map(s=>[s.id,s.phase]),[['claude','returned'],['gemini','returned']]);
  const group=c.snapshot('a').teams[0];
  await config(c,'team',{id:group.id,label:group.label,members:['gemini','claude']});
  assert.deepEqual(c.snapshot('a').teams.map(t=>t.members),[['gemini','claude']]);
  await assert.rejects(config(c,'team',{id:'team-unknown',label:'修改',members:['gemini','claude']}));
  assert.deepEqual(c.service.find('a',job.id).memberSessions.map(s=>[s.index,s.agent]),[[0,'claude'],[1,'gemini']]);
  assert.deepEqual(job.steps.filter(s=>s.includes('已返回')),['Claude Code · 已返回','Gemini CLI · 已返回']);
  assert.match(c.voice('a','2','查询智能体任务'),/SYNTHETIC_ACP_OK/);
  await c.close();
  const reopened=new AgentCenter(c.local,{discover});
  assert.equal(reopened.snapshot('a').jobs[0].result,job.result);
  assert.deepEqual(reopened.snapshot('a').jobs[0].stages,job.stages);
  assert.equal(reopened.service.active.size,0);await reopened.close();
});
test('review receives only the original and draft after author exits',async t=>{
  const log=[];
  const c=await setup(t,{open:async(member,opts)=>({
    close:async()=>{log.push('close '+member.location);},cancel:async()=>{},
    prompt:async text=>{log.push(text);opts.onUpdate({type:'message',text:member.location+' reply'});return {stopReason:'end_turn'};}
  })});
  await enable(c,'claude');await enable(c,'gemini');
  await config(c,'team',{label:'分析组',members:['claude','gemini']});log.length=0;
  c.voice('a','1','让分析组检查计划');
  const job=await done(c);
  assert.equal(job.result,'gemini reply');assert.equal(log[1],'close claude');
  assert.match(log[2],/claude reply/);assert.match(log[2],/检查计划/);
});
test('denied ACP action prevents handoff, cannot mark a failed turn as delivered',async t=>{
  const c=await setup(t,{discover:(_,spec)=>({...discover(_,spec),args:[fixture,'permission']})});
  await enable(c,'claude');await enable(c,'gemini');
  await config(c,'team',{label:'复核组',members:['claude','gemini']});
  c.voice('a','1','让复核组检查文字');
  const job=await done(c);
  assert.deepEqual(job.stages.map(s=>s.phase),['running','waiting']);
  assert.equal(job.status,'interrupted');assert.ok(!job.steps.some(s=>s.includes('Gemini')));
});
test('lease queue excludes team execution, cancellation is session scoped, no implicit rerun',async t=>{
  const coordinator=new WorkspaceCoordinator({limit:1});
  const c=await setup(t,{coordinator});
  await enable(c,'claude');
  const release=coordinator.tryAcquire('files',[c.dir]);
  c.voice('a','t','让Claude给出建议');await delay(60);
  const job=c.snapshot('a').jobs[0];assert.equal(job.status,'queued');
  assert.throws(()=>c.control('b',{action:'cancel',taskId:job.id,version:job.version}));
  assert.match(c.voice('a','t2','取消智能体任务'),/取消/);
  release();assert.equal((await done(c)).status,'cancelled');
});
test('custom catalog restricts command lookup to a fixed -acp executable; shell and arbitrary args are ignored',async t=>{
  const c=await setup(t);
  await config(c,'add',{id:'research',label:'Research',args:['--other'],command:'untrusted'});
  const spec=c.specs().at(-1);assert.deepEqual(spec.args,[]);
  fs.writeFileSync(path.join(c.local,'research-acp.cmd'),'');
  assert.equal(findAdapter(c.local,spec,c.local),null);
  const bin=path.join(c.local,'research-acp'+(process.platform==='win32'?'.exe':''));
  fs.writeFileSync(bin,'fixture only');
  assert.equal(findAdapter(c.local,spec,c.local).command,bin);
  await assert.rejects(c.configure({action:'remove',id:spec.id,revision:0}));
  await config(c,'remove',{id:spec.id});assert.equal(c.specs().length,6);
});


test('model selector accepts only explicitly advertised ACP values',async t=>{
  const c=await setup(t,{discover:(_,spec)=>({...discover(_,spec),args:[fixture,'models']})});
  await enable(c,'gemini');
  assert.deepEqual(c.snapshot('a').agents.find(x=>x.id==='gemini').models,['standard','small']);
  await assert.rejects(config(c,'configure',{id:'gemini',model:'unknown',enabled:true}));
  await config(c,'configure',{id:'gemini',model:'small',enabled:true});
  c.submit('a','model',{target:'gemini',request:'fixture'});
  assert.equal((await done(c)).status,'finished');
});
test('refuse credentials in requests and redact chunk boundaries before relay or storage',async t=>{
  const c=await setup(t,{open:async(member,opts)=>({
    close:async()=>{},cancel:async()=>{},
    prompt:async input=>{
      if(member.location==='gemini')assert.ok(!input.includes('secret-body-'));
      for(const text of ['sk-','secret-body-fixture-only'])opts.onUpdate({type:'message',text});
      return {stopReason:'end_turn'};
    }
  })});
  await enable(c,'claude');await enable(c,'gemini');
  await config(c,'team',{label:'复核组',members:['claude','gemini']});
  assert.throws(()=>c.submit('a','bad',{target:'gemini',request:'Bearer synthetic-fixture-only'}));
  c.voice('a','1','让复核组检查文字');
  assert.equal((await done(c)).result,'[REDACTED]');
});
test('running cancellation stops the first agent without starting the reviewer',async t=>{
  const c=await setup(t,{discover:(_,spec)=>({...discover(_,spec),args:[fixture,'cancel']})});
  await enable(c,'claude');await enable(c,'gemini');
  await config(c,'team',{label:'复核组',members:['claude','gemini']});
  c.voice('a','1','让复核组检查文字');
  for(let i=0;i<80&&!c.snapshot('a').jobs[0].steps.some(s=>s.includes('处理中'));i++)await delay(30);
  assert.match(c.voice('a','2','取消智能体任务'),/已请求/);
  const j=await done(c);assert.equal(j.status,'cancelled');
  assert.ok(!j.steps.some(s=>s.includes('Gemini')));
});
test('local path pin fails closed if changed or missing, corrupted state does not prevent startup',async t=>{
  const c=await setup(t);
  const spec=presets.find(a=>a.id==='gemini');
  const file=path.join(c.local,'gemini'+(process.platform==='win32'?'.exe':''));
  fs.writeFileSync(file,'synthetic');
  const pins=path.join(c.local,'acp-paths.json');
  fs.writeFileSync(pins,JSON.stringify({gemini:file}));assert.equal(findAdapter(c.local,spec,'').command,file);
  fs.writeFileSync(pins,JSON.stringify({gemini:file+'.missing'}));assert.equal(findAdapter(c.local,spec,c.local),null);
  fs.writeFileSync(c.file,'{');
  const next=new AgentCenter(c.local);
  assert.match(next.warning,/损坏/);assert.throws(()=>next.submit('a','1',{target:'gemini',request:'text'}));await next.close();
});
