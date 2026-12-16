import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {atomicJSON} from '../work-policy.mjs';
import {createSecretRedactor} from '../../engine/src/runtime/diagnostic-privacy.js';
import {ExecutorRegistry} from './registry.mjs';
import {WorkspaceCoordinator} from './workspace-coordinator.mjs';
import {ExternalTaskService,externalTerminal} from './task-service.mjs';
import {presets,findAdapter,parseAgentRequest} from './agent-catalog.mjs';
import {openChain} from './agent-chain.mjs';

const fail=message=>{throw Error(message);};
const digest=text=>crypto.createHash('sha256').update(text).digest('hex');
const labelOK=s=>typeof s==='string'&&/^[\p{L}\p{N}][\p{L}\p{N} _-]{1,23}$/u.test(s);
const connect=async(member,opts)=>{
  const {openAcpProcess}=await import('./acp-process.mjs');
  return openAcpProcess({...opts,command:member.command,args:member.args,model:member.model});
};
const statuses={queued:'已排队',starting:'启动中',running:'运行中',finished:'已返回文本，待复核',cancelled:'已取消',failed:'启动失败',interrupted:'已中断，请核对',cancel_requested:'正在取消'};

export class AgentCenter {
  constructor(local,{onActivity=()=>{},discover=findAdapter,open=connect,core=()=>false,sanitize=createSecretRedactor(),diagnosticsDirectory,coordinator=new WorkspaceCoordinator({limit:1})}={}){
    this.local=local;this.discover=discover;this.core=core;this.sanitize=sanitize;this.coordinator=coordinator;
    this.file=path.join(local,'agent-center.json');
    this.dir=path.join(local,'agent-sessions');
    fs.mkdirSync(this.dir,{recursive:true});
    this.config={version:1,revision:0,custom:[],teams:[],settings:{}};
    this.connect=(member,opts)=>open(member,{...opts,diagnosticsDirectory});
    try{
      if(fs.existsSync(this.file)){
        const cfg=JSON.parse(fs.readFileSync(this.file,'utf8'));
        if(cfg.version!==1||!Number.isSafeInteger(cfg.revision)||!Array.isArray(cfg.teams)||!Array.isArray(cfg.custom)||!cfg.settings)fail('配置无效');
        if(!cfg.teams.every(t=>/^team-[a-f0-9]{12}$/.test(t.id)&&labelOK(t.label)&&Array.isArray(t.members)&&t.members.length===2&&t.members.every(id=>typeof id==='string'))||
          !Object.values(cfg.settings).every(s=>Array.isArray(s.models)&&typeof s.fingerprint==='string'&&typeof s.enabled==='boolean'))
          fail('配置无效');
        this.config=cfg;
      }
      this.registry=this.build(this.config);
    }catch{
      this.warning='智能体配置损坏，已保留原文件并禁止派单。';
      this.config={version:1,revision:0,custom:[],teams:[],settings:{}};this.registry=this.build(this.config);
    }
    this.service=new ExternalTaskService(path.join(local,'agent-tasks'),{
      registry:this.registry, coordinator, sanitize, record:({data})=>onActivity(data), authorizeWorkspace:id=>{
        if(!/^[a-f0-9]{64}$/.test(id))fail('隔离目录编号无效');
        return path.join(this.dir,id);
      }
    });
  }
  specs(config=this.config){
    return [...presets,...config.custom.map(({id,label})=>{
      if(!/^custom-[a-z][a-z0-9-]{1,23}$/.test(id)||!labelOK(label))fail('自定义名称无效');
      return {id,label,role:'自定义 ACP',bin:id.slice(7)+'-acp',args:[]};
    })];
  }
  build(config){
    const registry=new ExecutorRegistry();
    const specs=this.specs(config);
    for(const entry of [...specs,...config.teams]){
      const stages=(entry.members||[entry.id]).map(id=>({id,label:specs.find(item=>item.id===id)?.label||id}));
      registry.register({id:entry.id,label:entry.label,capabilities:{cancel:true,stages},open:opts=>{
        const members=this.resolve(entry.id);
        return openChain(members,opts,this.connect,this.sanitize);
      }});
    }
    return registry;
  }
  lookup(spec){
    try{return this.discover(this.local,spec);}catch{return null;}
  }
  describe(spec){
    const runtime=this.lookup(spec),setting=this.config.settings[spec.id],tested=!!runtime&&runtime.fingerprint===setting?.fingerprint;
    return {...spec,location:runtime?.location,detected:!!runtime,tested,enabled:tested&&setting.enabled===true,
      voice:tested&&setting.enabled===true&&setting.voice===true,models:tested?setting.models:[],model:tested?setting.model:'',
      checked:tested?setting.checked:null};
  }
  resolve(target,voice=false){
    const team=this.config.teams.find(t=>t.id===target);
    const ids=team?team.members:[target];
    if(team&&(!Array.isArray(ids)||ids.length!==2||ids[0]===ids[1]))fail('团队配置无效');
    return ids.map(id=>{
      const spec=this.specs().find(a=>a.id===id);
      if(!spec)fail('没有这个智能体');
      const runtime=this.lookup(spec),s=this.config.settings[id];
      if(!runtime||runtime.fingerprint!==s?.fingerprint||!s.enabled)fail(spec.label+' 尚未测试并启用，未派单。');
      if(voice&&!s.voice)fail(spec.label+' 未允许语音派单，请在智能体中心开启。');
      return {...runtime,id,label:spec.label,model:s.model};
    });
  }
  view(job){
    const {id,executor,status,createdAt,request,result,error,version,quarantined,runtimeStopped}=job;
    return {id,executor,status,createdAt,request,result,error,version,quarantined,runtimeStopped,
      label:job.targetLabel||this.registry.list().find(x=>x.id===executor)?.label||executor,
      stages:job.stages?.map(({id,label,phase})=>({id,label,phase})),
      state:statuses[status]||status,steps:job.events.map(e=>e.detail)};
  }
  snapshot(owner,updatesOnly=false){
    const jobs=[...this.service.jobs.values()].filter(job=>job.sessionId===owner).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
    const status={revision:this.config.revision,core:this.core(),warning:this.warning||this.service.warnings[0],
      jobs:jobs.slice(0,20).map(j=>this.view(j)),busy:!!this.busy};
    // Polling for task changes should not scan the OS PATH on every heartbeat.
    if(updatesOnly)return status;
    const agents=this.specs().map(a=>this.describe(a));
    const teams=this.config.teams.map(t=>({...t,enabled:t.members.every(id=>agents.some(a=>a.id===id&&a.enabled))}));
    return {...status,agents,teams};
  }
  available(){
    if(this.warning||this.service.recoveryUnsafe||this.service.closing||this.blocked)fail('智能体服务暂不可用，请核对本地配置与未停止的进程。');
    if(this.busy)fail('正在测试连接，请稍后重试。');
  }
  ensureIdle(){
    if(this.busy||this.service.active.size||this.service.quarantines.size||[...this.service.jobs.values()].some(j=>!externalTerminal.has(j.status)))
      fail('请先处理正在运行或隔离中的智能体任务。');
  }
  async configure(value){
    this.available();this.ensureIdle();
    if(value.revision!==this.config.revision)fail('配置已变化，请刷新页面。');
    const {action,id}=value,next=structuredClone(this.config),spec=this.specs().find(a=>a.id===id);
    if(action==='probe'){
      if(!spec||value.confirm!==true)fail('请确认测试指定程序');
      const runtime=this.lookup(spec);
      if(!runtime||value.location!==runtime.location)fail('未检测到程序或路径已变化，请刷新。');
      if(this.coordinator.active||this.coordinator.quarantined)fail('请先结束团队任务或核对中断记录。');
      const cwd=fs.mkdtempSync(path.join(this.dir,'probe-'));
      const release=this.coordinator.tryAcquire('agent-probe',[cwd]);
      if(!release)fail('执行器正忙，请稍后重试。');
      this.busy=true;
      this.probeDone=new Promise(resolve=>{this.finishProbe=resolve;});
      this.probeController=new AbortController();
      let runner;
      try{
        runner=await this.connect(runtime,{cwd,signal:this.probeController.signal});
        const models=(runner.models||[]).filter(m=>typeof m==='string'&&m.length<=180).slice(0,100);
        next.settings[id]={fingerprint:runtime.fingerprint,checked:new Date().toISOString(),models,model:'',enabled:false,voice:false};
      }catch(e){
        if(e.cleanupIncomplete)this.blocked=e.cleanup;
        delete next.settings[id];this.persist(next);
        fail('ACP 连接未通过，已停用。请在原客户端检查登录、版本及启动路径。');
      }finally{
        try{await runner?.close();}
        catch{this.blocked=runner.close;fail('测试进程未确认停止，请先核对外部程序。');}
        finally{if(!this.blocked)release();this.busy=false;this.probeController=null;this.finishProbe();try{fs.rmdirSync(cwd);}catch{}}
      }
    }else if(action==='configure'){
      if(!spec||!this.describe(spec).tested)fail('请先完成连接测试。');
      const s=next.settings[id];
      if(value.model&&!s.models.includes(value.model))fail('执行器未提供这个模型');
      s.enabled=value.enabled===true;s.voice=s.enabled&&value.voice===true;s.model=value.model||'';
    }else if(action==='add'||action==='team'){
      const label=value.label?.trim();
      const existing=action==='team'&&id!==undefined?next.teams.find(t=>t.id===id):null;
      if(action==='team'&&id!==undefined&&!existing)fail('小组不存在，请刷新页面。');
      if(!labelOK(label)||this.registry.list().some(a=>a.id!==existing?.id&&a.label.toLowerCase()===label.toLowerCase())||
        ['claude','gemini','copilot','qoder','dsh','harness','团队','智能体'].includes(label.toLowerCase()))fail('名称需唯一，使用 2–24 个中英文字、数字、空格或短横线。');
      if(action==='add'){
        if(next.custom.length>=16||typeof id!=='string'||!/^[a-z][a-z0-9-]{1,23}$/.test(id))fail('请输入 2–24 位小写程序标识，最多 16 个自定义项。');
        next.custom.push({id:'custom-'+id,label});
      }else{
        const {members}=value;
        if((!existing&&next.teams.length>=16)||!Array.isArray(members)||members.length!==2||members[0]===members[1]||members.some(key=>!this.specs().some(a=>a.id===key)))fail('请选择两名不同成员，最多 16 组。');
        if(existing)Object.assign(existing,{label,members});
        else next.teams.push({id:'team-'+crypto.randomBytes(6).toString('hex'),label,members});
      }
    }else if(action==='remove'){
      if(next.teams.some(t=>t.members.includes(id)))fail('请先移除引用它的团队');
      if(![...next.custom,...next.teams].some(x=>x.id===id))fail('内置智能体不能移除');
      next.custom=next.custom.filter(a=>a.id!==id);next.teams=next.teams.filter(t=>t.id!==id);delete next.settings[id];
    }else fail('操作无效');
    this.persist(next);
  }
  persist(next){
    next.revision++;
    const registry=this.build(next);
    atomicJSON(this.file,next);
    this.config=next;this.registry=this.service.registry=registry;
  }
  submit(owner,rid,{target,request},voice=false){
    this.available();
    if(typeof request!=='string'||!request.trim()||request.length>4000||typeof rid!=='string'||!rid||rid.length>200)fail('任务内容或请求编号无效');
    if(this.sanitize(request)!==request)fail('任务疑似包含本机凭据，请移除后重试。');
    const key=digest(JSON.stringify([owner,rid]));
    const prev=[...this.service.jobs.values()].find(j=>j.sessionId===owner&&j.requestId===key);
    if(!prev){
      if(this.coordinator.quarantined)fail('请先核对中断任务并解除隔离。');
      this.resolve(target,voice);
    }
    const cwd=path.join(this.dir,key);
    if(!prev&&!fs.existsSync(cwd))fs.mkdirSync(cwd);
    return this.view(this.service.create(owner,key,{executor:target,rootId:key,request}));
  }
  control(owner,value){
    if(!['cancel','confirm_stopped'].includes(value.action))fail('不支持该控制操作');
    return this.view(this.service.control(owner,value));
  }
  voice(owner,turn,text){
    const cmd=parseAgentRequest(text,this.registry.list());
    if(!cmd)return null;
    try{
      if(cmd.action==='clarify')return '请指定一个智能体或已保存的小组，并说明要处理的文字。';
      if(cmd.action==='submit'){
        const job=this.submit(owner,turn,cmd,true);
        return job.label+'，任务状态为'+job.state+'。可以继续聊天，或说查询智能体任务。';
      }
      const jobs=this.snapshot(owner,true).jobs;
      if(!jobs.length)return '本次对话还没有智能体任务。';
      if(cmd.action==='cancel'){
        const pending=jobs.filter(j=>!externalTerminal.has(j.status));
        if(pending.length!==1)return '请在智能体中心选择要取消的具体任务。';
        this.control(owner,{action:'cancel',taskId:pending[0].id,version:pending[0].version});
        return '已请求取消智能体任务。';
      }
      const job=jobs[0];
      return job.label+'，'+job.state+'。'+(job.status==='finished'?job.result.slice(0,360):job.error||job.steps.at(-1)||'');
    }catch(error){return error.code?'本机智能体请求失败，请检查智能体中心。':error.message;}
  }
  async close(){
    this.probeController?.abort();
    await this.probeDone;
    await this.service.close();
    if(this.blocked)await this.blocked();
  }
}
