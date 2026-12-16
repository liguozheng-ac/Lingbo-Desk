import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {planTestSessions,planExternalSessions,reviewArchiveCandidate} from '../../scripts/team-test-session-plan.mjs';

test('direct ACP candidate requires an acknowledged task and exact Codex step within an isolated test run',t=>{
  const {args,binding}=fixture(t),local=path.join(args.runDirectory,'workspace','.local');
  const key='a'.repeat(64),cwd=path.join(local,'agent-sessions',key),dir=path.join(cwd,'step-1');
  fs.mkdirSync(dir,{recursive:true});
  const codex={agent:'codex',sessionId:binding.threadId,index:1};
  const job={schema:1,id:'external-33333333-3333-4333-8333-333333333333',kind:'external',attempt:1,sendState:'acknowledged',
    status:'finished',runtimeStopped:true,uncertain:false,cwd,rootId:key,requestId:key,memberSessions:[{agent:'harness',index:0},codex]};
  const plan=(...jobs)=>planExternalSessions({...args,local,jobs});
  const [candidate]=plan(job).candidates;
  assert.equal(candidate.cwd,fs.realpathSync(dir));assert.equal(candidate.threadId,binding.threadId);
  assert.equal(plan(job,{...job,id:'external-44444444-4444-4444-8444-444444444444'}).candidates.length,0);
  for(const patch of [{runtimeStopped:false},{attempt:2},{sendState:'unknown'},{uncertain:true},{quarantined:true},
      {cwd:args.runDirectory},{requestId:'bad'},{memberSessions:[{agent:'harness',index:0}]},{memberSessions:[codex,codex]}])
    assert.equal(plan({...job,...patch}).candidates.length,0);
  assert.throws(()=>planExternalSessions({...args,local:args.artifactsDirectory,jobs:[job]}));
});

function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'lingbo-session-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const run=path.join(root,'artifacts/run'),cwd=path.join(run,'workspace');fs.mkdirSync(cwd,{recursive:true});
 const job={schema:1,kind:'team',id:'team-11111111-1111-4111-8111-111111111111',cwd,status:'completed',runtimeStopped:true,uncertain:false,approvals:[],members:[{role:'lead',conversation_id:'own'}]};
 const binding={conversationId:'own',threadId:'22222222-2222-4222-8222-222222222222',status:'idle'};
 const args={artifactsDirectory:path.join(root,'artifacts'),runDirectory:run,jobs:[job],bindings:[binding]};
 return {args,job,binding,cwd,root};
}
test('exact finished test binding produces a metadata-only archive candidate',t=>{const f=fixture(t),p=planTestSessions(f.args);assert.equal(p.candidates.length,1);assert.equal(p.candidates[0].threadId,f.binding.threadId);assert.equal(p.operation,'archive_only');assert.equal('request' in p.candidates[0],false);});
test('active, uncertain, pending approval and unconfirmed exit are not candidates',t=>{for(const change of [{status:'running'},{status:'interrupted'},{runtimeStopped:false},{uncertain:true},{approvals:[{}]}]){const f=fixture(t);Object.assign(f.job,change);assert.equal(planTestSessions(f.args).candidates.length,0);}});
test('ordinary workspaces and missing or ambiguous session mappings fail closed',t=>{for(const change of ['outside','missing','duplicate','busy']){const f=fixture(t);if(change==='outside')f.job.cwd=f.root;if(change==='missing')f.args.bindings=[];if(change==='duplicate')f.args.bindings.push({...f.binding});if(change==='busy')f.binding.status='running';assert.equal(planTestSessions(f.args).candidates.length,0);}const f=fixture(t);f.args.runDirectory=f.args.artifactsDirectory;assert.throws(()=>planTestSessions(f.args));});
test('a thread shared between tasks requires review instead of eager archival',t=>{const f=fixture(t);f.args.jobs.push({...f.job,id:'team-33333333-3333-4333-8333-333333333333'});assert.equal(planTestSessions(f.args).candidates.length,0);});
test('fresh app metadata must match host, identity, directory and idle state',t=>{const f=fixture(t),c=planTestSessions(f.args).candidates[0],thread={id:c.threadId,kind:'codex',hostId:'local',cwd:f.cwd,status:{type:'idle'}};assert.equal(reviewArchiveCandidate(c,thread),true);for(const change of [{id:'other'},{kind:'chatgpt'},{hostId:'remote'},{cwd:f.root},{status:{type:'active'}},{activeFlags:['running']}])assert.equal(reviewArchiveCandidate(c,{...thread,...change}),false);});
