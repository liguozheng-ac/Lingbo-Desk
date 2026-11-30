import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import net from 'node:net';import {fileURLToPath} from 'node:url';
import {startTeamCoreFixture} from '../test-support/team-core-fixture.mjs';
import {windowsCrypt} from '../windows-secret-store.mjs';import {workerEnvironment} from '../../runtime/worker-environment.mjs';import {startManagedProcess} from '../../runtime/worker-process.mjs';

async function wait(read,test){for(let i=0;i<180;i++){const value=await read();if(test(value))return value;await new Promise(r=>setTimeout(r,60));}throw Error('Gateway test state timeout');}
test('real gateway keeps old entry, authenticates team routes, binds approvals and delivers only verified own-session files',{skip:process.platform!=='win32',timeout:30000},async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'lingbo-team-gateway-')),workspace=path.join(root,'gateway'),cwd=path.join(root,'files');fs.mkdirSync(path.join(workspace,'.local'),{recursive:true});fs.mkdirSync(cwd);fs.writeFileSync(path.join(cwd,'quote.txt'),'SYNTHETIC_SOURCE');const core=await startTeamCoreFixture();
 const config={version:1,origin:core.origin,username:'admin',password:'synthetic-test-password',recipe:{leaderId:'leader',workerId:'worker',leaderModel:'fixture',workerModel:'fixture'}};fs.writeFileSync(path.join(workspace,'.local/core-connection.dpapi'),await windowsCrypt('protect',Buffer.from(JSON.stringify(config))));
 const s=net.createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const port=s.address().port;await new Promise(r=>s.close(r));
 const bundled=path.join(process.env.LOCALAPPDATA||'','Programs/LingboDesk/resources/python/python.exe');
 const managed=startManagedProcess(process.execPath,[fileURLToPath(new URL('../server.mjs',import.meta.url))],{cwd:root,env:{...workerEnvironment(),VOICE_AGENT_WORKSPACE:workspace,LINGBO_GATEWAY_PORT:String(port),...(fs.existsSync(bundled)?{VOICE_PYTHON:bundled}:{})},diagnosticsDirectory:path.join(root,'logs'),shutdownMs:3000,killMs:2000});
 t.after(async()=>{await managed.stop().catch(()=>{});await core.close();fs.rmSync(root,{recursive:true,force:true});});
 const origin='http://127.0.0.1:'+port;await wait(async()=>{try{return await fetch(origin+'/bootstrap').then(r=>r.ok);}catch{return false;}},Boolean);
 const {token}=await fetch(origin+'/bootstrap').then(r=>r.json());
 const api=async(route,body,owner='owner',requestId='request-1')=>{const r=await fetch(origin+route,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'X-Lingbo-Session':owner,'X-Request-ID':requestId,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});return {status:r.status,value:await r.json()};};
 assert.equal((await fetch(origin+'/teams/status')).status,401);assert.equal((await fetch(origin+'/teams',{headers:{Origin:'https://example.com'}})).status,403);
 assert.match(await fetch(origin+'/workspace').then(r=>r.text()),/资料整理/);assert.match(await fetch(origin+'/teams').then(r=>r.text()),/请确认具体动作/);
 assert.equal((await fetch(origin+'/team-workspace-view.mjs')).status,200);
 let status=await wait(()=>api('/teams/status'),r=>r.value.connected);assert.equal(status.value.jobs.length,0);
 const grant=await api('/work/permissions',{action:'grant',directory:cwd,mode:'read',revision:status.value.permissions.revision});assert.equal(grant.status,200);const rootId=grant.value.roots[0].id;
 const submission={rootId,request:'Create a report from synthetic quote',outputs:['report.md']};const created=await api('/teams/submit',submission);assert.equal(created.status,200);const id=created.value.task.id;assert.equal((await api('/teams/submit',submission)).value.task.id,id);
 status=await wait(()=>api('/teams/status'),r=>r.value.jobs[0]?.status==='awaiting_approval');const approval=status.value.jobs[0].approvals[0];assert.equal(approval.target,path.join(cwd,'report.md'));assert.equal(approval.supported,true);
 assert.deepEqual((await api('/teams/status',undefined,'other')).value.jobs,[]);
 assert.notEqual((await api('/teams/approve',{taskId:id,approvalId:approval.id,version:1,approved:true},'other')).status,200);
 assert.equal(core.calls.filter(c=>c.route.endsWith('/confirm')).length,0);
 assert.notEqual((await api('/work/submit',{request:'Concurrent file operation',rootIds:[rootId]})).status,200);
 const ref='11111111-2222-4333-8444-555555555555',stale=await api('/teams/approve',{taskId:id,approvalId:approval.id,version:0,approved:true},'owner',ref);assert.equal(stale.status,409);assert.equal(stale.value.error.code,'APPROVAL_STATE_CHANGED');assert.equal(stale.value.error.reference,ref);
 const accepted=await api('/teams/approve',{taskId:id,approvalId:approval.id,version:1,approved:true});assert.equal(accepted.status,200);
 status=await wait(()=>api('/teams/status'),r=>r.value.jobs[0]?.status==='completed');assert.equal(status.value.jobs[0].artifacts.length,1);assert.equal(fs.readFileSync(path.join(cwd,'quote.txt'),'utf8'),'SYNTHETIC_SOURCE');
 const downloaded=await fetch(origin+'/teams/artifact/'+id+'/report.md',{headers:{Authorization:'Bearer '+token,'X-Lingbo-Session':'owner'}});assert.equal(downloaded.status,200);assert.match(await downloaded.text(),/SYNTHETIC FIXTURE/);
 assert.notEqual((await fetch(origin+'/teams/artifact/'+id+'/report.md',{headers:{Authorization:'Bearer '+token,'X-Lingbo-Session':'other'}})).status,200);
 const duplicate=await api('/teams/approve',{taskId:id,approvalId:approval.id,version:1,approved:true});assert.notEqual(duplicate.status,200);assert.equal(core.calls.filter(c=>c.route.endsWith('/confirm')).length,1);
 const diagnostics=fs.readdirSync(path.join(workspace,'.local/diagnostics')).filter(n=>n.endsWith('.jsonl')).flatMap(n=>fs.readFileSync(path.join(workspace,'.local/diagnostics',n),'utf8').trim().split('\n').map(l=>JSON.parse(l)));assert(diagnostics.some(e=>e.type==='team.approval'&&e.reference===ref&&e.code==='APPROVAL_STATE_CHANGED'));assert(diagnostics.some(e=>e.type==='team.approval'&&e.phase==='acknowledged'));assert.equal(JSON.stringify(diagnostics).includes('SYNTHETIC_SOURCE'),false);
 const second=await api('/teams/submit',{...submission,outputs:['denied.md']},'owner','request-2');assert.equal(second.status,200);
 status=await wait(()=>api('/teams/status'),r=>r.value.jobs.find(j=>j.id===second.value.task.id)?.status==='awaiting_approval');const next=status.value.jobs.find(j=>j.id===second.value.task.id);await api('/teams/approve',{taskId:next.id,approvalId:next.approvals[0].id,version:1,approved:false});await wait(()=>api('/teams/status'),r=>r.value.jobs.find(j=>j.id===next.id)?.status==='finished');assert.equal(fs.existsSync(path.join(cwd,'denied.md')),false);
});
