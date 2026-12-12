import {createHash} from 'node:crypto'
import path from 'node:path'
import fs from 'node:fs'
import {zstdDecompressSync,constants} from 'node:zlib'
import {DatabaseSync} from 'node:sqlite'

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
export const taskId = id => typeof id === 'string' && id.startsWith('team-') && uuid.test(id.slice(5))
const hash = data => createHash('sha256').update(data).digest('hex')
const digest = s => /^[a-f0-9]{64}$/.test(s) ? s : null
const limit = 16 * 1024 * 1024
const states = new Set(['queued','starting','running','awaiting_approval','cancel_requested','completed','finished','cancelled','interrupted','failed'])
const tools = new Set(['team_members','team_read_messages','team_task_list','team_task_create','team_send_message','team_task_update'])
const sameDir = (a,b) => typeof a==='string' && path.isAbsolute(a) && path.relative(a,b)===''
function requireMatch(ok) { if (!ok) throw Error('Source mismatch') }
function read(file,max=limit) {
  const st=fs.lstatSync(file)
  requireMatch(st.isFile() && !st.isSymbolicLink() && st.size<=max)
  return fs.readFileSync(file)
}
function child(root, segments) {
  let current=root
  for (const item of segments) {
    requireMatch(item && item!=='.' && item!=='..' && !/[\\/:]/.test(item))
    current=path.join(current,item)
    requireMatch(!fs.lstatSync(current).isSymbolicLink())
  }
  return current
}
function ledger(local,id,dir){
  requireMatch(taskId(id))
  const j=JSON.parse(read(child(local,['team-tasks',id+'.json']),4*1024*1024))
  requireMatch(j.id===id && j.schema===1 && j.kind==='team' && sameDir(j.cwd,dir) && states.has(j.status))
  return j
}
function bindings(local,j) {
  const db=new DatabaseSync(child(local,['managed-core','aionui-backend.db']),{readOnly:true})
  try {
    const get=db.prepare('SELECT session_id FROM acp_session WHERE conversation_id = ?')
    const ids=['lead','teammate'].map(role=>{
      const members=j.members.filter(m=>m.role===role)
      if(members.length!==1)return null
      const rows=get.all(members[0].conversation_id)
      return rows.length===1 && uuid.test(rows[0].session_id) ? rows[0].session_id : null
    })
    requireMatch(!ids[0] || ids[0]!==ids[1])
    return ids
  }finally{db.close()}
}
function codexFile(home,id,at){
  const dirs=[['archived_sessions']]
  for(let delta of [0,-1,1]){
    const date=new Date(Date.parse(at)+86400000*delta)
    dirs.push(['sessions',...date.toISOString().slice(0,10).split('-')])
  }
  const hits=[]
  for(const parts of dirs){
    let dir
    try{dir=child(home,parts)}catch{continue}
    for(const name of fs.readdirSync(dir))
      if(name.startsWith('rollout-') && name.endsWith('-'+id+'.jsonl'))hits.push(path.join(dir,name))
  }
  requireMatch(hits.length===1)
  return hits[0]
}
function dshFile(local,id){
  const dir=child(local,['core-agents','harness','sessions'])
  const hits=[]
  for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
    if(!entry.isDirectory() || entry.isSymbolicLink())continue
    try{hits.push(child(dir,[entry.name,id,'session.v4.jsonl.zstd']))}catch{}
  }
  requireMatch(hits.length===1)
  return hits[0]
}
function records(bytes) {
  const lines=bytes.toString('utf8').split('\n')
  const out=[]
  for(let i=0;i<lines.length;i++) {
    if(!lines[i])continue
    try{out.push(JSON.parse(lines[i]))}catch{requireMatch(i===lines.length-1)}
  }
  return out
}
// JS-based Codex clients wrap MCP calls in exec. Match only actual tool syntax
// and require a separate role/kind/time match before marking a call corroborated.
function codex(j,id,rows,add){
  const meta=rows[0]
  requireMatch(meta.type==='session_meta' && meta.payload.id===id && sameDir(meta.payload.cwd,j.cwd))
  const trace=(j.trace||[]).filter(t=>t.role==='lead')
  for(const r of rows){
    if(r.type!=='response_item')continue
    const p=r.payload,at=Date.parse(r.timestamp)
    let names=[]
    if(p.type==='custom_tool_call' && p.name==='exec' && typeof p.input==='string'){
      names=[...p.input.matchAll(/\btools\.mcp__aionui_team__(team_[a-z_]+)\s*\(/g)].map(m=>m[1])
    }else if(p.type==='function_call'){
      names=[String(p.name).replace(/^mcp__aionui[-_]team__/,'')]
    }
    for(const op of names){
      if(!tools.has(op))continue
      const idx=trace.findIndex(t=>t.kind===op && Math.abs(Date.parse(t.firstSeen)-at)<12000)
      if(idx<0)continue
      const t=trace.splice(idx,1)[0]
      add(at,'codex',op,'call')
      if(['failed','completed'].includes(t.status))add(Date.parse(t.at),'core',op,t.status,null,'codex')
    }
  }
}
function argsOf(r) {
  try{return typeof r==='string'?JSON.parse(r):r||{}}catch{return {}}
}
function dsh(j,id,rows,add,files){
  const meta=rows[0]
  requireMatch(meta.type==='session' && meta.id===id && sameDir(meta.cwd,j.cwd))
  const calls=new Map(),asked=new Map(),writes=new Map()
  for(const r of rows){
    const d=r.data,t=r.time
    if(!d || !Number.isFinite(t))continue
    if(r.type==='tool/call'){
      const op=String(d.name).replace(/^mcp__aionui-team__/,'')
      if(!tools.has(op)&&op!=='read'&&op!=='write')continue
      const a=argsOf(d.arguments)
      const f=typeof a?.file_path==='string'?files.find(v=>path.relative(v.file,path.resolve(j.cwd,a.file_path))===''):null
      const record={op,ref:Number.isSafeInteger(r.seq)?r.seq:null,key:f?.key,sha:op==='write'&&typeof a?.content==='string'?hash(a.content):null}
      if(add(t,'dsh',op,'call',record.key,null,record.ref))calls.set(d.callId,record)
    }
    if(r.type==='approval/asked' && calls.has(d.callId)){
      const c=calls.get(d.callId)
      asked.set(d.id,c)
      add(t,'dsh','approval','asked',c.key)
    }
    if(r.type==='approval/decided' && asked.has(d.id)){
      const c=asked.get(d.id)
      const allowed=d.outcome==='allowed-once'
      c.approved=allowed
      add(t,'dsh','approval',allowed?'allowed':'other',c.key)
    }
    if(r.type==='tool/result'){
      const m=d.message,c=calls.get(m?.toolCallId)
      if(!c || typeof m.isError!=='boolean')continue
      if(!add(t,'dsh',c.op,m.isError?'failed':'completed',c.key,null,c.ref))continue
      if(!m.isError && c.key && c.op==='write')writes.set(c.key,{at:t,sha:c.sha,approved:!!c.approved})
      if(!m.isError && c.op==='read' && writes.has(c.key))writes.get(c.key).readAt=t
      calls.delete(m.toolCallId)
    }
  }
  return writes
}
const demoNames=new Set(['报价A.txt','报价B.txt','采购对比.md'])
function fileSpecs(j,showNames){
  return [...j.inputs.map((f,i)=>({...f,key:'i'+i,label:'资料 '+(i+1)})),
    ...j.outputs.map((name,i)=>({name,key:'o'+i,label:'产物 '+(i+1),sha256:j.verification?.artifacts?.find(f=>f.name===name)?.sha256}))]
    .map(f=>{
      requireMatch(typeof f.name==='string' && !/[\\/:\0]/.test(f.name) && !['.','..',''].includes(f.name))
      return {...f,file:path.join(j.cwd,f.name),label:showNames&&demoNames.has(f.name)?f.name:f.label}
    })
}
function inspectFile(spec,write){
  const result={label:spec.label,key:spec.key,expected:digest(spec.sha256),write:write||null}
  try{
    const b=read(spec.file)
    return {...result,state:'present',sha:hash(b),bytes:b.length}
  }catch(e){return {...result,state:e.code==='ENOENT'?'absent':'unavailable'}}
}
export function snapshot({local,home,id,dir,showNames=false}){
  const j=ledger(local,id,dir),start=Date.parse(j.createdAt)
  const end=j.runtimeStopped?Date.parse(j.updatedAt):Date.now()
  requireMatch(Number.isFinite(start)&&Number.isFinite(end)&&end>=start)
  const files=fileSpecs(j,showNames),events=[]
  const add=(at,source,op,state,key=null,role=null,ref=null)=>{
    if(!Number.isFinite(at)||at<start||at>end)return false
    events.push({at,source,op,state,key,role,ref})
    return true
  }
  for(const t of j.transitions||[])if(states.has(t.status))add(Date.parse(t.at),'core','status',t.status)
  let ids=[]
  try{ids=bindings(local,j)}catch{}
  const sources={codex:null,dsh:null}
  let writes=new Map()
  if(ids[0])try{
    codex(j,ids[0],records(read(codexFile(home,ids[0],j.createdAt))),add)
    sources.codex=ids[0].slice(0,8)
  }catch{}
  if(ids[1])try{
    const raw=read(dshFile(local,ids[1]))
    const bytes=zstdDecompressSync(raw,{maxOutputLength:limit,...(j.runtimeStopped?{}:{finishFlush:constants.ZSTD_e_flush})})
    writes=dsh(j,ids[1],records(bytes),add,files)
    sources.dsh=ids[1].slice(0,8)
  }catch{}
  return {task:id.slice(5,13),start,end,stopped:j.runtimeStopped===true,status:j.status,sources,verified:j.verification?.verified===true && j.verification?.inputsUnchanged===true,
    events:events.sort((a,b)=>a.at-b.at),files:files.map(v=>inspectFile(v,writes.get(v.key)))}
}
