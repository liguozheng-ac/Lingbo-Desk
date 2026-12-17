import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import net from 'node:net';
import {workerEnvironment} from '../../runtime/worker-environment.mjs';
import {startWindowsJob} from '../../runtime/windows-job-process.mjs';
import {withinTime} from '../../runtime/worker-process.mjs';

const pause=(ms,signal)=>new Promise((resolve,reject)=>{if(signal.aborted)return reject(Error('Closed'));const abort=()=>{clearTimeout(timer);reject(Error('Closed'));};const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve();},ms);signal.addEventListener('abort',abort,{once:true});});
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
export function validateCoreRuntime(runtime){
  if(!runtime||!path.isAbsolute(runtime.executable||'')||!path.isAbsolute(runtime.dataDirectory||'')||!path.isAbsolute(runtime.workDirectory||'')||!Number.isInteger(runtime.port)||runtime.port<1024||runtime.port>65535||!/^\d+\.\d+\.\d+$/.test(runtime.version||'')||!/^[a-f0-9]{64}$/.test(runtime.sha256||'')||typeof runtime.encryptionSecret!=='string'||runtime.encryptionSecret.length<32||runtime.encryptionSecret.length>256)throw Error('团队运行配置无效');
  if(!fs.lstatSync(runtime.executable).isFile()||hash(runtime.executable)!==runtime.sha256)throw Error('团队运行程序校验失败，未启动');
  for(const dir of [runtime.dataDirectory,runtime.workDirectory]){if(!fs.statSync(dir).isDirectory()||path.resolve(dir).toLowerCase()!==fs.realpathSync(dir).toLowerCase())throw Error('团队目录必须存在且不能使用链接');}
  const marker=JSON.parse(fs.readFileSync(path.join(runtime.dataDirectory,'lingbo-managed-runtime.json'),'utf8'));
  if(marker.kind!=='lingbo-managed-core'||marker.version!==1)throw Error('团队目录缺少专用运行标记');
}
async function available(port){const server=net.createServer();await new Promise((resolve,reject)=>{server.once('error',()=>reject(Error('团队服务端口已占用，不会接管或关闭其它程序')));server.listen(port,'127.0.0.1',resolve);});await new Promise(resolve=>server.close(resolve));}

export class CoreRuntime {
  constructor({runtime,client,recipe,username,password,python,onUnavailable=()=>{},jobFactory=startWindowsJob,startupMs=45000,monitorMs=5000}){
    Object.assign(this,{runtime,client,recipe,username,password,python,onUnavailable,jobFactory,startupMs,monitorMs});
    this.state='stopped';this.message='团队服务尚未启动';this.executors=[];this.closing=false;this.cleanupPending=false;
  }
  get status(){return {mode:'managed',state:this.state,message:this.message,version:this.runtime.version,executors:this.executors.map(v=>({...v})),...(this.pid?{pid:this.pid}:{})};}
  get ready(){return this.state==='ready'&&this.client.status.connected;}
  start(){
    if(this.closing)return Promise.reject(Error('团队服务正在关闭'));
    if(this.starting)return this.starting;
    if(this.ready)return Promise.resolve(this.status);
    if(this.cleanupPending)return Promise.reject(Error('上次进程清理未确认，不能再次启动'));
    this.starting=this.initialize().finally(()=>{this.starting=null;});return this.starting;
  }
  async initialize(){
    this.generation=(this.generation||0)+1;
    clearTimeout(this.monitorTimer);
    this.state='starting';this.message='正在检查并启动团队服务';this.executors=[];this.abort=new AbortController();
    try{
      validateCoreRuntime(this.runtime);
      if(!this.job||this.job.closed){
        await available(this.runtime.port);if(this.closing)throw Error('Closed');
        const r=this.runtime;
        this.job=this.jobFactory({python:this.python,command:r.executable,args:['--host','127.0.0.1','--port',String(r.port),'--data-dir',r.dataDirectory,'--work-dir',r.workDirectory,'--identity-mode','webui','--managed-resources-mode','bundled','--log-level','warn'],cwd:r.workDirectory,env:{...workerEnvironment(),AIONUI_ENCRYPTION_SECRET:r.encryptionSecret},mutex:'Local\\LingboCore-'+crypto.createHash('sha256').update(fs.realpathSync(r.dataDirectory).toLowerCase()).digest('hex'),onExit:result=>{
          if(!result.confirmed)this.cleanupPending=true;
          if(!result.expected&&!this.closing){this.state='failed';this.pid=null;this.executors=this.executors.map(e=>({...e,state:'unavailable'}));this.message='团队运行进程异常退出；任务不会自动重发，请核对后重新启动';this.client.disconnect();this.onUnavailable();}
        }});
        const {pid}=await withinTime(this.job.ready,10000);this.pid=pid;
      }
      const deadline=Date.now()+this.startupMs;
      while(true){
        if(this.closing||this.job.closed)throw Error('Closed');
        try{const response=await fetch(`http://127.0.0.1:${this.runtime.port}/api/auth/status`,{redirect:'manual',signal:AbortSignal.any([this.abort.signal,AbortSignal.timeout(1000)])});await response.body?.cancel();if(response.ok)break;}catch{}
        if(Date.now()>=deadline)throw Error('团队服务启动超时');await pause(150,this.abort.signal);
      }
      await this.client.login({username:this.username,password:this.password,signal:this.abort.signal});
      const assistants=await this.client.listAssistants({signal:this.abort.signal});
      for(const [name,id]of [['Codex 协调员',this.recipe.leaderId],['Harness 执行员',this.recipe.workerId]]){
        const assistant=Array.isArray(assistants)&&assistants.find(a=>a.id===id&&a.enabled===true);
        if(!assistant?.agent_id)throw Error('执行器配置缺失');
        const check={name,state:'checking'};
        this.executors.push(check);
        try {
          await this.client.checkAgent(assistant.agent_id,{signal:this.abort.signal});
        } catch(error) {
          check.state='unavailable';
          throw error;
        }
      }
      const checked=await this.client.listAssistants({signal:this.abort.signal});
      for(let i=0;i<this.executors.length;i++){
        const id=i===0?this.recipe.leaderId:this.recipe.workerId,ok=checked.some(a=>a.id===id&&a.enabled===true&&a.team_selectable===true&&a.agent_status==='online');
        this.executors[i].state=ok?'ready':'unavailable';
      }
      if(this.closing||this.executors.some(e=>e.state!=='ready'))throw Error('执行器未就绪');
      this.state='ready';this.message='团队服务与两类执行器已就绪';this.monitor();return this.status;
    }catch(error){
      this.client.disconnect();this.onUnavailable();
      if(this.job&&!this.job.closed){try{await this.job.stop();}catch{this.cleanupPending=true;}}
      const safeReasons=new Set(['团队运行配置无效','团队运行程序校验失败，未启动','团队目录必须存在且不能使用链接','团队目录缺少专用运行标记','团队服务端口已占用，不会接管或关闭其它程序','团队服务启动超时','该团队数据目录已由另一 Lingbo 服务占用','团队进程组启动失败','团队进程守护程序不可用','执行器配置缺失','执行器未就绪']);
      const unavailable=this.executors.find(e=>e.state==='unavailable');
      const reason=error.code==='CORE_AUTH_EXPIRED'?'Core 登录失败，请检查本机凭据':
        unavailable ? unavailable.name+(error.code==='CORE_ABORTED'?' 预检超时或被取消，请检查启动耗时':' 预检未通过，请检查执行器路径与登录状态') :
        safeReasons.has(error.message)?error.message:'请检查团队程序、目录及执行器登录状态';
      if(!this.closing){this.state='failed';this.message=this.cleanupPending?'团队进程清理未确认，请先核对；已阻止再次启动':`团队服务未就绪：${reason}。修正后点击检查并启动。`;}
      throw Error(this.message);
    }
  }
  monitor(){
    if(this.closing||this.state!=='ready')return;
    const generation=this.generation;
    this.monitorTimer=setTimeout(async()=>{
      if(generation!==this.generation)return;
      try{await this.client.listAssistants({signal:this.abort.signal});}
      catch{if(generation===this.generation&&!this.closing&&this.state==='ready'){this.state='failed';this.executors=this.executors.map(e=>({...e,state:'unavailable'}));this.message='团队连接已失效；没有自动重连或重发任务，请核对后检查并启动';this.client.disconnect();this.onUnavailable();}}
      if(generation===this.generation)this.monitor();
    },this.monitorMs);this.monitorTimer.unref?.();
  }
  async close(){
    this.closing=true;clearTimeout(this.monitorTimer);this.abort?.abort();this.client.disconnect();
    if(this.starting)await this.starting.catch(()=>{});
    if(this.job){const result=await this.job.stop();if(!result.confirmed)throw Error('团队进程清理未确认');}
    if(this.cleanupPending)throw Error('团队进程清理未确认');
    this.state='stopped';this.message='团队服务及所属进程已停止';this.pid=null;
  }
}
