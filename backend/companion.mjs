import {randomUUID} from 'node:crypto';
import {readBody} from './request-body.mjs';

const kinds={agent:'智能体',work:'后台工作',team:'文件团队',report:'报告'};
const live=new Set(['starting','queued','running','pause_requested','cancel_requested','verifying']);
const labels={starting:'启动中',queued:'已排队',running:'执行中',pause_requested:'暂停中',paused:'已暂停',cancel_requested:'取消中',cancelled:'已取消',completed:'已完成',failed:'失败',interrupted:'已中断',verifying:'核验中'};
export function taskRow(kind,j,owner){
  const review=!!(j.approval||j.approvals?.length||j.status==='awaiting_approval');
  const done=j.status==='completed'||(kind==='agent'&&j.status==='finished');
  const group=review?'review':live.has(j.status)?'running':done?'done':j.status==='cancelled'?'cancelled':j.status==='paused'?'paused':'attention';
  const title=kind==='report'?(j.kind==='web'?'网页报告':j.sourceId?'资料报告':'示例报告'):String(j.request||kinds[kind]).slice(0,220);
  const status=review?'待审批':j.clarification?'待补充':kind==='agent'&&j.state?j.state:j.status==='finished'?'待核验':labels[j.status]||'需核对';
  const link={work:'/workspace?',report:'/?',team:'/teams?',agent:'/agents?'}[kind]+new URLSearchParams({task:j.id,session:owner});
  return {id:j.id,kind,label:j.label||kinds[kind],title,group,status,link,stages:j.stages instanceof Array&&kind==='agent'?j.stages:[],
    files:(Array.isArray(j.artifacts)?j.artifacts:[]).map(a=>typeof a==='string'?a:a?.name).filter(Boolean).slice(0,12),
    result:kind==='agent'||kind==='work'?String(j.result||'').slice(0,16000):'',
    at:j.updatedAt||j.createdAt};
}
export function timeline({tasks,teams,work,agents},owners){
  const rows=[];
  for(const owner of new Set(owners.filter(Boolean))){
    for(const [kind,list] of [['team',teams.service?.list(owner)||[]],['agent',agents.snapshot(owner,true).jobs],['work',work.list(owner)]]){
      for(const j of list)rows.push(taskRow(kind,j,owner));
    }
    for(const j of tasks.jobs.values())if(j.sessionId===owner)rows.push(taskRow('report',tasks.snapshot(j.id),owner));
  }
  return rows.sort((a,b)=>new Date(b.at)-new Date(a.at));
}

// A single in-memory hand-off to the stage that owns the model database.
// Timed-out requests are never replayed on the next heartbeat.
export class StageRelay {
  last=0; current=null; pending=null;
  constructor(timeout=45000){this.timeout=timeout;}
  online(){return Date.now()-this.last<7000;}
  request(action,value,upload){
    if(!this.online())throw Error('角色未连接。请打开 Lingbo 主窗口再试。');
    if(this.pending)throw Error('角色正在处理上一次请求，请稍候。');
    if(!['list','inspect','preview','save','apply','rename','remove','discard'].includes(action))throw Error('角色操作无效');
    return new Promise((resolve,reject)=>{
      const id=randomUUID();
      const timer=setTimeout(()=>{this.pending=null;reject(Error('角色操作超时，请刷新核对结果。'));},this.timeout);
      this.pending={id,action,value,upload,finish:(data)=>{clearTimeout(timer);this.pending=null;
        if(data.error)reject(Error(String(data.error).slice(0,160)));else resolve(data.result);}};
    });
  }
  pulse(data){
    this.last=Date.now();
    this.current={mic:data.mic===true,speaking:data.speaking===true,model:String(data.model||'').slice(0,80),fault:data.fault===true};
    const p=this.pending;
    if(!p||p.sent)return null;
    p.sent=true;
    return {id:p.id,action:p.action,value:p.value};
  }
  async route(url,req,res,json,details){
    const route=url.pathname.slice('/studio/'.length);
    if(route==='upload'&&req.method==='GET'){
      const p=this.pending;
      if(!p?.sent||p.id!==url.searchParams.get('id')||!p.upload)throw Error('预览已失效');
      res.writeHead(200,{'Content-Type':p.upload.type,'Cache-Control':'no-store'});
      res.end(p.upload.bytes);p.upload=null;return;
    }
    if(req.method!=='POST')throw Error('操作无效');
    if(route==='inspect'){
      const type=req.headers['content-type']||'';
      if(!/^multipart\/form-data;\s*boundary=[-\w]{1,120}$/i.test(type)||!this.online()||this.pending)throw Error('请连接空闲的桌面角色后选择模型');
      const bytes=await readBody(req,65*1024*1024);
      return json(res,200,await this.request(route,{}, {type,bytes}));
    }
    const value=JSON.parse(await readBody(req,route==='reply'?8*1024*1024:2048));
    if(route==='pulse')return json(res,200,{command:this.pulse(value),...details()});
    if(route==='reply'){
      if(this.pending?.sent&&value.id===this.pending.id)this.pending.finish(value);
      return json(res,200,{});
    }
    return json(res,200,await this.request(route,value));
  }
}
export function appearance(personal){
  const {mode='work',tone='natural'}=personal.state;
  return {mode,tone,revision:personal.state.revision};
}
export function setAppearance(personal,{mode,tone,revision}){
  if(!['work','companion'].includes(mode)||!['natural','gentle','concise'].includes(tone)||!Number.isSafeInteger(revision))throw Error('请刷新后选择有效的模式和风格');
  personal.commit(next=>Object.assign(next,{mode,tone}),revision);
  return appearance(personal);
}
export function manner(personal){
  const {mode,tone}=appearance(personal);
  return (mode==='work'?'工作模式。优先说明结论、进度和需要确认的事项，减少寒暄。':'陪伴模式。自然回应对方的感受，适当追问，避免机械列点。')+
    ({natural:'用自然的口语。',gentle:'用温和友善的语气。',concise:'尽量用一到两句话回答，必要的风险和确认不能省略。'}[tone]||'');
}
