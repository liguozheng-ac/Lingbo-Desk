import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import {randomBytes} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify,parseArgs} from 'node:util'
import {pathToFileURL} from 'node:url'
import {snapshot,taskId} from './evidence.mjs'

const run=promisify(execFile)
const ps=String.raw`
$ErrorActionPreference='Stop'
$wrappers=Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" | Where-Object { $_.CommandLine -match '[/\\]core-adapter[/\\]agent-wrapper\.mjs"?\s+"?(codex|dsh)"?\s' }
foreach($wrapper in $wrappers){
  if($wrapper.CommandLine -notmatch '[/\\]core-adapter[/\\]agent-wrapper\.mjs"?\s+"?(codex|dsh)"?\s'){continue}
  $role=$Matches[1]
  foreach($child in Get-CimInstance Win32_Process -Filter "ParentProcessId=$($wrapper.ProcessId)"){
    if($role -eq 'dsh' -and $child.CommandLine -match 'dsh-desktop-host[/\\]lib[/\\]cli\.js' -and $child.CommandLine -match '--profile\s+acp'){
      Write-Output "dsh $($child.ProcessId)"
    }
    if($role -eq 'codex' -and $child.CommandLine -match 'codex-acp'){
      foreach($bin in Get-CimInstance Win32_Process -Filter "ParentProcessId=$($child.ProcessId) AND Name='codex.exe'"){
        Write-Output "codex $($bin.ProcessId)"
      }
    }
  }
}
`
export async function pids(){
  if(process.platform!=='win32')return null
  const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-Command',ps],{timeout:6500,windowsHide:true})
  const result={codex:[],dsh:[]}
  for(const line of stdout.trim().split(/\r?\n/)){
    const pair=/^(codex|dsh) (\d+)$/.exec(line)
    if(pair)result[pair[1]].push(Number(pair[2]))
  }
  return result
}
export function page(data){
  const source=fs.readFileSync(path.join(import.meta.dirname,'panel.html'),'utf8')
  return source.replace('/*DATA*/null',()=>JSON.stringify(data).replaceAll('<','\\u003c'))
}
export function sampler(take,pidSource=pids){
  const changes=[]
  const seen=new Map()
  let processIds=null,checking=false,last=0
  return function sample(){
    const now=Date.now()
    const data=take()
    if(!data.stopped && now-last>=4000 && !checking){
      last=now
      checking=true
      pidSource().then(ids=>{processIds=ids}).catch(()=>{processIds=null}).finally(()=>{checking=false})
    }
    for(const f of data.files){
      const state=f.sha||f.state
      if(seen.has(f.key)&&seen.get(f.key)!==state){
        changes.push({at:now,source:'disk',op:'change',state:f.state,key:f.key})
        if(changes.length>80)changes.shift()
      }
      seen.set(f.key,state)
    }
    return {...data,observed:now,processIds:data.stopped?null:processIds,changes:[...changes]}
  }
}
export function serve(sample){
  const secret='/'+randomBytes(20).toString('hex')+'/'
  let view=null
  const update=()=>{try{view=sample()}catch{view=null}}
  update()
  const timer=setInterval(update,1200)
  const server=http.createServer((req,res)=>{
    const host='127.0.0.1:'+server.address().port
    res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'")
    res.setHeader('Cache-Control','no-store')
    res.setHeader('Referrer-Policy','no-referrer')
    res.setHeader('X-Content-Type-Options','nosniff')
    if(req.method!=='GET'||req.headers.host!==host||(req.headers.origin&&req.headers.origin!=='http://'+host)
        ||![secret,secret+'data'].includes(req.url)){res.writeHead(404).end();return}
    if(req.url===secret)res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(page(null))
    else res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(view))
  })
  server.scope=secret.slice(1)
  server.once('close',()=>clearInterval(timer))
  server.listen(0,'127.0.0.1',()=>console.log('http://127.0.0.1:'+server.address().port+secret))
  return server
}
const clock=t=>new Date(t+8*3600000).toISOString().slice(11,23)
export function terminal(sample){
  let state='',seen=new Set(),timer
  function tick(){
    let d
    try{d=sample()}catch{
      if(state!=='waiting')console.log('Waiting for exact task and directory match...')
      state='waiting'
      return
    }
    const mode=d.stopped?'STOPPED / HISTORY':'LIVE'
    const stamp=[mode,d.sources.codex,d.sources.dsh,JSON.stringify(d.processIds)].join(':')
    if(stamp!==state){
      console.log('\n'+mode+'   TASK '+d.task+'   UTC+08:00')
      for(const key of ['codex','dsh']){
        const ids=d.processIds?.[key]
        console.log(key.toUpperCase().padEnd(8)+'session '+(d.sources[key]||'unmatched')+'   runtime PID '+(ids?.join(', ')||'n/a'))
      }
      state=stamp
    }
    const count=new Map()
    for(const e of [...d.events,...d.changes].sort((a,b)=>a.at-b.at)){
      const item=JSON.stringify(e)
      count.set(item,(count.get(item)||0)+1)
      const key=item+count.get(item)
      if(seen.has(key))continue
      seen.add(key)
      const name=d.files.find(f=>f.key===e.key)?.label||''
      console.log(clock(e.at),e.source.toUpperCase().padEnd(6),e.op.padEnd(20),e.state.padEnd(13),name)
    }
    if(d.stopped){
      clearInterval(timer)
      for(const f of d.files){
        const match=f.sha&&f.sha===f.expected
        console.log(f.label,f.sha||f.state,match?'ledger match':'not verified',f.write?.sha&&f.write.sha===f.sha?'DSH write match':'')
      }
      if(!d.sources.codex||!d.sources.dsh)process.exitCode=2
    }
  }
  timer=setInterval(tick,1200)
  tick()
}
function main(){
  const {values:v}=parseArgs({options:{terminal:{type:'boolean'},task:{type:'string'},directory:{type:'string'},run:{type:'string'},workspace:{type:'string'},export:{type:'string'},'demo-names':{type:'boolean'}}})
  if(v.terminal&&v.export)throw Error()
  if(v.run ? (v.task||v.directory) : (!taskId(v.task)||!v.directory))throw Error()
  const local=path.resolve(v.workspace||path.join(process.env.LOCALAPPDATA,'LingboDesk'),'.local')
  const home=path.resolve(process.env.CODEX_HOME||path.join(os.homedir(),'.codex'))
  let id=v.task, dir=v.directory&&fs.realpathSync(v.directory)
  const root=v.run&&fs.realpathSync(v.run)
  function take(){
    if(!id){
      const intent=JSON.parse(fs.readFileSync(path.join(root,'intent.json'),'utf8'))
      if(!taskId(intent.taskId)||fs.realpathSync(intent.dir)!==path.join(root,'quotes'))throw Error()
      dir=fs.realpathSync(intent.dir)
      id=intent.taskId
    }
    if(fs.realpathSync(dir)!==dir)throw Error()
    return snapshot({id,dir,local,home,showNames:v['demo-names']})
  }
  if(v.export){
    const data=take()
    if(!data.stopped||!data.sources.codex||!data.sources.dsh)throw Error()
    fs.writeFileSync(v.export,page({...data,observed:Date.now()}),{flag:'wx'})
    console.log('Exported',data.events.length,'events')
  }else if(v.terminal)terminal(sampler(take))
  else serve(sampler(take))
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
  try{main()}catch{console.error('Check --task and --directory or --run. Export requires two matched logs, stopped runtime and a new file.');process.exitCode=1}
}
