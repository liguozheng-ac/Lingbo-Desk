import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { openAcpProcess } from '../executors/acp-process.mjs';
import { workerEnvironment } from '../../runtime/worker-environment.mjs';
const fixture=fileURLToPath(new URL('../test-support/acp-fixture.mjs',import.meta.url));
function config(t,mode,extra={}){
 const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'lingbo-acp-'));t.after(()=>fs.rmSync(cwd,{recursive:true,force:true}));
 return {command:process.execPath,args:[fixture,mode],cwd,env:workerEnvironment(),diagnosticsDirectory:path.join(cwd,'diagnostics'),handshakeTimeoutMs:500,closeTimeoutMs:50,shutdownMs:50,killMs:1000,...extra};
}
test('official ACP SDK connects an owned child and normalizes output without persisting stream bodies',async t=>{
 const events=[],options=config(t,'normal',{onUpdate:x=>events.push(x)}),runner=await openAcpProcess(options);t.after(()=>runner.close());
 assert.equal((await runner.prompt('Synthetic task')).stopReason,'end_turn');assert.equal(events[0].text,'SYNTHETIC_ACP_OK');await runner.close();
 const logs=fs.readdirSync(options.diagnosticsDirectory).map(n=>fs.readFileSync(path.join(options.diagnosticsDirectory,n),'utf8')).join('');assert.doesNotMatch(logs,/private stderr|SYNTHETIC_ACP_OK|Synthetic task/);
});
test('approval tool id and exact reject option round trip without granting permanent permission',async t=>{
 const events=[],runner=await openAcpProcess(config(t,'permission',{onUpdate:x=>events.push(x),onPermission:async p=>{assert.equal(p.toolCallId,'tool');assert.equal(events[0].title,'write');return{optionId:'no'};}}));t.after(()=>runner.close());
 assert.equal((await runner.prompt('Synthetic permission')).stopReason,'end_turn');assert.equal(events.at(-1).text,'REJECTED');await runner.close();
});
test('session cancel waits for the peer terminal result and closing is idempotent',async t=>{
 let runner;const observed=new Promise(resolve=>{void(async()=>{runner=await openAcpProcess(config(t,'cancel',{onUpdate:()=>resolve()}));})().catch(t.assert.fail);});
 while(!runner)await new Promise(r=>setTimeout(r,5));t.after(()=>runner.close());
 const pending=runner.prompt('Synthetic long task');await observed;await runner.cancel();assert.equal((await pending).stopReason,'cancelled');await Promise.all([runner.close(),runner.close()]);
});
test('startup timeout or stdout corruption cleans the owned runtime before rejecting',async t=>{
 for(const mode of ['hang-init','bad-stdout'])await assert.rejects(openAcpProcess(config(t,mode)),/初始化或会话恢复失败/);
});
test('missing persisted session fails closed instead of silently creating a replacement',async t=>{
 await assert.rejects(openAcpProcess(config(t,'normal',{externalSessionId:'missing'})),/未自动新建替代会话/);
});
test('child exit rejects an in-flight prompt; cleanup and forced owned-process termination complete',async t=>{
 const runner=await openAcpProcess(config(t,'exit-mid'));t.after(()=>runner.close());await assert.rejects(runner.prompt('Synthetic disconnect'));await runner.close();
 const hung=await openAcpProcess(config(t,'hang-exit'));t.after(()=>hung.close());await hung.close();
});
