import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import {DatabaseSync} from 'node:sqlite'
import {zstdCompressSync} from 'node:zlib'
import {once} from 'node:events'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import {snapshot} from './evidence.mjs'
import {page,serve,sampler} from './monitor.mjs'

function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'lingbo-observer-'))
  t.after(()=>{
    const target=fs.realpathSync(root)
    assert.equal(path.dirname(target),fs.realpathSync(os.tmpdir()))
    assert.match(path.basename(target),/^lingbo-observer-[\w-]+$/)
    fs.rmSync(target,{recursive:true})
  })
  const id='team-'+randomUUID(),cid=randomUUID(),did=randomUUID()
  const local=path.join(root,'local'),dir=path.join(root,'quotes'),home=path.join(root,'home')
  const start=Date.parse('2026-12-12T12:30:00Z')
  const at=n=>new Date(start+n).toISOString()
  const save=(file,value)=>{
    fs.mkdirSync(path.dirname(file),{recursive:true})
    fs.writeFileSync(file,value)
  }
  const ledger=path.join(local,'team-tasks',id+'.json')
  const dbFile=path.join(local,'managed-core','aionui-backend.db')
  fs.mkdirSync(path.dirname(dbFile),{recursive:true})
  const db=new DatabaseSync(dbFile)
  db.exec('create table acp_session(conversation_id text,session_id text)')
  const add=db.prepare('insert into acp_session values(?,?)')
  add.run('leader',cid);add.run('worker',did);db.close()
  const output=path.join(dir,'private-file.md')
  const job={schema:1,kind:'team',id,cwd:dir,createdAt:at(0),updatedAt:at(2000),runtimeStopped:false,status:'running',
    request:'hidden-prompt',members:[{conversation_id:'leader',role:'lead'},{conversation_id:'worker',role:'teammate'}],
    trace:[{role:'lead',kind:'team_task_create',firstSeen:at(200),at:at(400),status:'completed'}],
    transitions:[{status:'running',at:at(15)}],inputs:[],outputs:['private-file.md']}
  const persist=()=>save(ledger,JSON.stringify(job))
  persist()
  fs.mkdirSync(dir)
  const cfile=path.join(home,'sessions','2026','12','12','rollout-test-'+cid+'.jsonl')
  const crows=[{type:'session_meta',payload:{id:cid,cwd:dir}},{type:'response_item',timestamp:at(55),payload:{type:'custom_tool_call',name:'exec',input:'await tools.mcp__aionui_team__team_task_create({})'}},{type:'response_item',timestamp:at(65),payload:{type:'reasoning',text:'never-expose'}}]
  const serial=a=>a.map(r=>JSON.stringify(r)).join('\n')+'\n'
  const codex=()=>save(cfile,serial(crows))
  codex()
  const file=path.join(local,'core-agents','harness','sessions','demo',did,'session.v4.jsonl.zstd')
  const rows=[{type:'session',id:did,cwd:dir}]
  const record=(type,data)=>rows.push({type,time:start+500+rows.length,seq:rows.length,data})
  const flush=()=>save(file,zstdCompressSync(serial(rows)))
  const content='never-expose'
  record('tool/call',{name:'write',callId:'w',arguments:JSON.stringify({file_path:output,content})})
  record('approval/asked',{id:1,callId:'w'})
  flush()
  const write=()=>{
    save(output,content)
    record('approval/decided',{id:1,outcome:'allowed-once'})
    record('tool/result',{message:{toolCallId:'w',isError:false}})
    record('tool/call',{name:'read',callId:'r',arguments:{file_path:output}})
    record('tool/result',{message:{toolCallId:'r',isError:false}})
    flush()
  }
  const finish=()=>{
    job.runtimeStopped=true;job.status='completed';job.transitions.push({status:'completed',at:at(2000)})
    job.verification={verified:true,inputsUnchanged:true,artifacts:[{name:'private-file.md',sha256:createHash('sha256').update(content).digest('hex')}]}
    persist()
  }
  const take=()=>snapshot({id,local,home,dir})
  return {take,write,finish,output,job,persist,crows,codex,rows,record,flush,file}
}

test('live source, pending approval, disk appearance, write and readback, subsequent change',async t=>{
  const f=fixture(t)
  const sample=sampler(f.take,async()=>({codex:[12],dsh:[34]}))
  const a=sample()
  assert.ok(a.sources.codex&&a.sources.dsh)
  assert.equal(a.files[0].state,'absent')
  assert.equal(a.files[0].write,null)
  assert.equal(a.events.at(-1).state,'asked')
  await new Promise(r=>setImmediate(r))
  f.write()
  const b=sample()
  assert.equal(b.changes.length,1)
  assert.deepEqual(b.processIds.dsh,[34])
  assert.ok(b.files[0].write.approved&&b.files[0].write.readAt>b.files[0].write.at)
  f.finish()
  const c=sample()
  assert.equal(c.processIds,null)
  assert.equal(c.files[0].sha,c.files[0].expected)
  assert.equal(c.files[0].sha,c.files[0].write.sha)
  assert.doesNotMatch(page(c),/never-expose|private-file|hidden-prompt|lingbo-observer-/)
  fs.writeFileSync(f.output,'changed')
  assert.notEqual(sample().files[0].sha,c.files[0].expected)
})
test('fails closed on mismatched bindings, core without native evidence, invalid directories',t=>{
  const f=fixture(t)
  f.rows[0].id=randomUUID();f.flush()
  f.crows[0].payload.cwd=path.dirname(f.job.cwd);f.codex()
  const r=f.take()
  assert.deepEqual(r.sources,{codex:null,dsh:null})
  assert.equal(r.events.length,1)
  f.job.cwd=path.dirname(f.job.cwd);f.persist()
  assert.throws(f.take)
})
test('rejects traversal and unsupported data, ignores events outside the task',t=>{
  const f=fixture(t)
  f.write();f.finish()
  f.rows.push({type:'tool/call',time:Date.now()+864000000000,data:{name:'read',arguments:{}}})
  f.flush()
  assert.equal(f.take().events.filter(e=>e.op==='read').length,2)
  fs.writeFileSync(f.file,'invalid')
  assert.equal(f.take().sources.dsh,null)
  f.job.outputs=['../other'];f.persist()
  assert.throws(f.take)
})
test('loopback only, scoped route, no cross-origin requests or mutations',async t=>{
  const f=fixture(t)
  const server=serve(f.take)
  t.after(()=>server.close())
  await once(server,'listening')
  const base='http://127.0.0.1:'+server.address().port+'/'
  const url=base+server.scope
  assert.equal((await fetch(base)).status,404)
  assert.equal((await fetch(url,{method:'POST'})).status,404)
  assert.equal((await fetch(url,{headers:{Origin:'https://example.com'}})).status,404)
  assert.equal((await fetch(url)).status,200)
  assert.equal((await (await fetch(url+'data')).json()).status,'running')
})
