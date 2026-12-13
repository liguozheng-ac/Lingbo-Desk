import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';
import {workerEnvironment} from './worker-environment.mjs';
import {withinTime} from './worker-process.mjs';

// Executable/config are operator-owned. The guardian never logs child output.
export function startWindowsJob({python, command, args, cwd, env, mutex, onExit=()=>{}}) {
  if(process.platform!=='win32')throw Error('团队进程组管理当前仅支持 Windows');
  const host=spawn(python,['-u',fileURLToPath(new URL('./windows-job-host.py',import.meta.url))],{env:workerEnvironment(),windowsHide:true,stdio:['pipe','pipe','pipe']});
  let started=false,stopped,expected=false,settled=false,stopping,resolveStart,rejectStart;
  const ready=new Promise((resolve,reject)=>{resolveStart=resolve;rejectStart=reject;});
  ready.catch(()=>{});
  const lines=createInterface({input:host.stdout,crlfDelay:Infinity});
  lines.on('line',line=>{try{if(line.length>2048)throw Error();const v=JSON.parse(line);if(v.event==='started'&&Number.isSafeInteger(v.pid)&&v.pid>0){started=true;resolveStart({pid:v.pid});}else if(v.event==='stopped'&&v.activeProcesses===0)stopped=v;else if(v.event==='error')rejectStart(Error(v.code==='RUNTIME_BUSY'?'该团队数据目录已由另一 Lingbo 服务占用':'团队进程组启动失败'));}catch{rejectStart(Error('团队进程组响应无效'));}});
  host.stderr.on('data',()=>{});host.stdin.on('error',()=>{});
  host.on('error',()=>rejectStart(Error('团队进程守护程序不可用')));
  const done=new Promise(resolve=>host.once('close',(code)=>{settled=true;rejectStart(Error('团队进程在就绪前退出'));const result={code,confirmed:!!stopped,expected,reason:stopped?.reason||'guardian_exited',exitCode:stopped?.exitCode??null};try{onExit(result);}catch{}resolve(result);}));
  const payload=JSON.stringify({command,args,cwd,env,mutex});
  if(Buffer.byteLength(payload)>256*1024){host.stdin.end();throw Error('团队运行配置过大');}
  host.stdin.write(payload+'\n');
  return {host,ready,done,get closed(){return settled;},get started(){return started;},
    stop(){if(stopping)return stopping;expected=true;stopping=(async()=>{if(!settled)host.stdin.end('stop\n');try{const r=await withinTime(done,11000);if(!r.confirmed)throw Error('团队进程退出未得到完整回执');return r;}catch{if(!settled)host.kill();throw Error('团队进程清理结果待核对');}})();return stopping;}
  };
}
