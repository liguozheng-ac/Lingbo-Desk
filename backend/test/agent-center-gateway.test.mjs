import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import {setTimeout as delay} from 'node:timers/promises';
import {startManagedProcess} from '../../runtime/worker-process.mjs';
import {workerEnvironment} from '../../runtime/worker-environment.mjs';

test('real gateway exposes the catalog, accepts only original turns, scopes results, and never replays retries',{timeout:25000},async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lingbo-catalog-'));
  const base=path.resolve(import.meta.dirname,'../test-support');
  const bin=path.join(root,'.local','acp-bin','node_modules','@google','gemini-cli');
  fs.mkdirSync(bin,{recursive:true});
  fs.writeFileSync(path.join(bin,'package.json'),JSON.stringify({name:'@google/gemini-cli',bin:{gemini:'fixture.mjs'}}));
  fs.copyFileSync(path.join(base,'acp-fixture.mjs'),path.join(bin,'fixture.mjs'));
  const s=net.createServer();
  await new Promise(r=>s.listen(0,'127.0.0.1',r));const port=s.address().port;await new Promise(r=>s.close(r));
  const gateway=startManagedProcess(process.execPath,[path.join(base,'work-context-gateway.mjs')],{
    cwd:root,diagnosticsDirectory:path.join(root,'logs'),env:{...workerEnvironment(),VOICE_AGENT_WORKSPACE:root,LINGBO_GATEWAY_PORT:String(port),DEEPSEEK_API_KEY:'synthetic-fixture-only'}
  });
  t.after(async()=>{await gateway.stop();await fs.promises.rm(root,{recursive:true,force:true,maxRetries:10});});
  const origin='http://127.0.0.1:'+port;
  let token;
  for(let n=0;!token&&n<100;n++){
    try{token=(await (await fetch(origin+'/bootstrap')).json()).token;}catch{await delay(50);}
  }
  assert.ok(token);
  assert.equal((await fetch(origin+'/agents/status')).status,401);
  assert.match(await (await fetch(origin+'/agents')).text(),/智能体中心/);
  const access=(route,data,headers={})=>fetch(origin+route,{method:data?'POST':'GET',body:data?JSON.stringify(data):undefined,
    headers:{Authorization:'Bearer '+token,'X-Lingbo-Session':'voice-a','Content-Type':'application/json',...headers}});
  const read=async(...args)=>{const res=await access(...args);const value=await res.json();assert.equal(res.status,200,value.error?.message);return value;};
  const config='/agents/config',status='/agents/status';
  const a=(await read(status)).agents.find(a=>a.id==='gemini');
  assert.ok(a.detected&&a.location.endsWith('fixture.mjs'));
  await read(config,{revision:0,action:'probe',id:a.id,confirm:true,location:a.location});
  await read(config,{revision:1,action:'configure',id:a.id,enabled:true,voice:true});
  const msg='请让 Gemini 总结这句话';
  const body={messages:[{role:'user',content:msg}],stream:false};
  const turn={'X-Lingbo-Turn-Input':encodeURIComponent(msg),'X-Voice-Trace':'test-voice-1'};
  const chat='/v1/chat/completions';
  const unclear='请让 Gemini 只新建采购对比点md叠改原件，现在执行';
  const clarified=await read(chat,body,{...turn,'X-Lingbo-Turn-Input':encodeURIComponent(unclear)});
  assert.match(clarified.choices[0].message.content,/本轮未执行/);
  assert.equal((await access('/agents/submit',{request:unclear,target:'gemini'})).status,400);
  for(const page of ['/skills','/','/teams','/workspace','/agents']){
    const html=await (await fetch(origin+page)).text();
    assert.match(html,/aria-current="page"/);
    assert.match(html,/Skills/);
    if(page==='/skills'){assert.match(html,/skill-import/);assert.doesNotMatch(html,/id="services"|entry\.js/);}
  }
  assert.deepEqual(Object.keys(await read('/personal/skills')).sort(),['revision','skills']);
  assert.equal((await fetch(origin+'/agent-icons/claude.svg')).headers.get('content-type'),'image/svg+xml');
  assert.notEqual((await fetch(origin+'/agent-icons/private.svg')).status,200);
  await read(chat,body);
  await read(chat,body,{...turn,'X-Lingbo-Notice':'1'});
  assert.equal((await read(status)).jobs.length,0);
  const reply=await read(chat,body,turn);
  assert.match(reply.choices[0].message.content,/Gemini CLI.*排队/);
  await read(chat,body,turn);
  let jobs;
  for(let n=0;n<80;n++){
    jobs=(await read(status)).jobs;if(jobs[0]?.status==='finished')break;
    await delay(50);
  }
  assert.equal(jobs.length,1);
  assert.equal(jobs[0].status,'finished');assert.equal(jobs[0].result,'SYNTHETIC_ACP_OK');
  assert.equal((await read(status,undefined,{'X-Lingbo-Session':'voice-b'})).jobs.length,0);
  assert.equal((await access(config,{revision:2,action:'remove',id:a.id},{Origin:'https://example.invalid'})).status,403);
});
