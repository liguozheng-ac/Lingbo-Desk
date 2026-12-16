import {renderMonitor,showPreview} from './team-monitor.mjs';
import {request} from './client-api.mjs';
import {submitApproval,safeApprovalReceipt,approvalFeedbackText} from './team-approval-feedback.mjs';
import {approvalTime,teamWorkspaceState} from './team-workspace-view.mjs';
const $=id=>document.getElementById(id),state={token:'',owner:'',defaultOwner:'',activeSessionId:null,sessionInitialized:false,online:false,enabled:false,connected:false,busy:false,jobs:[],selected:null,permissions:{revision:0,roots:[]},pending:null};
const sessionParam=new URL(location.href).searchParams.get('session'),explicitSession=/^[A-Za-z0-9_:.-]{1,200}$/.test(sessionParam||'')?sessionParam:null;
let fixedSession=!!explicitSession;
let targetId=new URL(location.href).searchParams.get('task');
const labels={queued:'排队中',starting:'准备团队',running:'团队执行中',awaiting_approval:'等待你的确认',cancel_requested:'正在停止',interrupted:'需要核对',completed:'文件已核验',finished:'执行结束，待核验',cancelled:'已取消',failed:'执行失败'};
const api=(url,data,extra={})=>request(url,{token:state.token,owner:state.owner,data,...extra});
const node=(tag,text,cls)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(text!==undefined)el.textContent=text;return el;};
const current=()=>state.jobs.find(j=>j.id===state.selected);
let noticeTimer;
function notice(value='',temporary=false){
 clearTimeout(noticeTimer);
 $('notice').textContent=value;$('notice').hidden=!value;
 if(temporary)noticeTimer=setTimeout(()=>notice(),3500);
}
function update(el,key,make){if(el.dataset.binding===key)return;el.dataset.binding=key;el.replaceChildren(...make());}
function updateCountdowns(){
 for(const el of document.querySelectorAll('[data-approval-expiry]')){const time=approvalTime(Number(el.dataset.approvalExpiry));el.querySelector('.approval-clock').textContent=time.text;el.querySelector('.approval-clock').classList.toggle('urgent',time.urgent);for(const b of el.querySelectorAll('button'))b.disabled=state.busy||!state.online||time.expired||(b.dataset.approve==='true'&&el.dataset.supported!=='true');}
 const view=teamWorkspaceState(state.jobs,state.selected);$('approval-banner').hidden=!view.pending.length;const summary=`有 ${view.pending.length} 项文件动作等待审批`;if($('approval-summary').textContent!==summary)$('approval-summary').textContent=summary;$('review-approval').disabled=state.busy||!state.online;
}
function renderApprovalReceipt(receipt){
 $('approval-feedback').hidden=!receipt||receipt.taskId!==state.selected;
 if(receipt)$('approval-feedback-text').textContent=approvalFeedbackText(receipt);
}
function showApprovalReceipt(receipt){
 const safe=safeApprovalReceipt(receipt);if(!safe)return;state.approvalReceipt=safe;
 try{sessionStorage.setItem('lingbo-team-approval-result',JSON.stringify(safe));}catch{}
 renderApprovalReceipt(safe);
 if(safe.outcome!=='sending')$('approval-feedback').scrollIntoView({block:'nearest'});
}
function render(){
 const view=teamWorkspaceState(state.jobs,state.selected);
 if(!state.connected && state.enabled && state.runtime?.mode==='managed')$('system').open=true;
 $('session-status').textContent=state.owner&&state.owner===state.activeSessionId?'已关联当前角色对话':state.owner===state.defaultOwner?'当前使用独立工作台对话':'已固定到之前选择的角色对话';$('session-status').title=state.owner;
 $('follow-character').disabled=state.busy||!!state.pending||!state.online||!state.activeSessionId||state.owner===state.activeSessionId;
 $('standalone').disabled=state.busy||!!state.pending||!state.online||state.owner===state.defaultOwner;
 $('runtime-card').hidden=state.runtime?.mode!=='managed';$('runtime-status').textContent=state.runtime?.message||'';
 $('runtime-start').disabled=state.busy||!state.online||['starting','ready'].includes(state.runtime?.state);
 update($('executor-status'),JSON.stringify(state.runtime?.executors||[]),()=>(state.runtime?.executors||[]).map(e=>node('li',`${e.name} · ${e.state==='ready'?'已就绪':e.state==='checking'?'检查中':'不可用'}`)));
 $('connection').textContent=!state.online?'本机连接中断':!state.enabled?'团队服务未启用':state.connected?'团队服务已连接':'团队服务暂不可用';
 const locked=state.busy||!state.online||!state.enabled||!state.connected;
 $('create').disabled=state.busy;
 $('submit').disabled=locked||!state.permissions.roots.length||view.blocked;$('submit').textContent=state.pending?'核对上次提交结果':'创建新任务 ↗';
 for(const id of ['task-request','outputs','roots'])$(id).disabled=state.busy||!!state.pending;
 $('grant').disabled=state.busy||!state.online||!!state.pending;
 update($('roots'),JSON.stringify(state.permissions.roots),()=>{const old=$('roots').value;const rows=state.permissions.roots.map(r=>{const o=node('option',r.path);o.value=r.id;o.selected=r.id===old;return o;});return rows.length?rows:[node('option','先添加具体资料目录')];});
 update($('history'),JSON.stringify(state.jobs.map(j=>[j.id,j.status,j.updatedAt,state.selected])),()=>state.jobs.length?state.jobs.slice().reverse().slice(0,25).map(j=>{const b=node('button');b.className=j.id===state.selected?'selected':'';b.append(node('strong',j.request.slice(0,90)),node('small',labels[j.status]||j.status));b.onclick=()=>{state.selected=j.id;$('reviewed').checked=false;render();$('current').scrollIntoView({block:'start'});};return b;}):[node('p','暂无任务。')]);
 const job=current();$('current').hidden=!job;$('approvals-card').hidden=!job?.approvals?.length;
 $('result-card').hidden=!job?.result;$('result').textContent=job?.result||'';
 if(job){$('task-status').textContent=labels[job.status]||job.status;$('task-body').textContent=job.request;$('task-meta').textContent='任务 '+job.id.slice(5,13)+'  ·  '+job.cwd.split(/[\\/]/).at(-1)+'  ·  '+job.outputs.join('、');$('task-error').textContent=job.error||'';$('task-error').hidden=!job.error;$('cancel').disabled=state.busy||!state.online||['cancelled','completed','finished','failed','cancel_requested'].includes(job.status);$('recovery').hidden=job.status!=='interrupted';$('release').disabled=state.busy||!state.online||!$('reviewed').checked;}
 update($('progress'),JSON.stringify(job?.progress||[]),()=>job?.progress?.length?job.progress.map(p=>node('li',`${p.subject} · ${p.status==='completed'?'已完成':p.status==='in_progress'?'执行中':'待处理'}`)):[node('li','等待团队任务板记录。')]);
 renderMonitor(state,job,update);
 update($('approvals'),JSON.stringify([job?.id,job?.version,job?.approvals,state.busy,state.online]),()=> (job?.approvals||[]).map(a=>{
  const card=node('section');card.dataset.approvalExpiry=String(a.expiresAt||0);card.dataset.supported=String(a.supported===true);const clock=node('p');clock.className='approval-clock';card.append(clock);card.append(node('h3',`${a.member} · ${a.title||'未识别动作'}`));if(a.target)card.append(Object.assign(node('p',a.target),{className:'approval-target'}));if(a.reason)card.append(node('p',a.reason));if(a.supported && typeof a.detail?.content==='string'){
    card.append(node('p','即将新建的文件内容','hint'),node('pre',a.detail.content));
    const detail=node('details');
    detail.append(node('summary','查看完整工具参数'),node('pre',JSON.stringify(a.detail,null,2)));
    card.append(detail);
  }else card.append(node('pre',JSON.stringify(a.detail||{},null,2)));const row=node('div');row.className='row';
  for(const [approved,text]of [[true,'确认这一项新建文件'],[false,'拒绝此动作']]){const b=node('button',text);b.dataset.approve=String(approved);b.className=approved?'primary':'';b.disabled=state.busy||!state.online||(approved&&!a.supported);b.onclick=()=>operation(async()=>{const result=await submitApproval({request:api,owner:state.owner,task:job,approval:a,approved,onReceipt:showApprovalReceipt});if(result)state.selected=result.task.id;});row.append(b);}card.append(row);return card;
 }));
 const filesLocked=state.busy||!state.online||!state.enabled;
 update($('artifacts'),JSON.stringify([state.owner,job?.id,job?.artifacts,filesLocked,state.monitor?.reveal]),()=>job?.artifacts?.length?job.artifacts.map(a=>{
   const row=node('div'),actions=node('div'),body=node('div',a.name);
   row.className='file';actions.className='row';
   const sha=node('small',a.bytes+' B · SHA256 '+a.sha256.slice(0,16)+'…');sha.title=a.sha256;
   body.append(sha);
   function action(text,handler,primary=false){
     const button=node('button',text);
     button.disabled=filesLocked;
     if(primary)button.className='primary';
     button.onclick=handler;
     actions.append(button);
   }
   if(/\.(txt|md|csv)$/i.test(a.name))action('打开报告',async()=>{
     const owner=state.owner;
     try{
       const response=await api('/teams/artifact/'+job.id+'/'+encodeURIComponent(a.name),undefined,{raw:true});
       const text=await response.text();
       if(owner===state.owner&&job.id===state.selected)showPreview(a.name,text);
     }catch(error){notice(error.message);}
   },true);
   if(state.monitor?.reveal)action('打开文件夹',()=>operation(async()=>{await api('/teams/reveal',{taskId:job.id,name:a.name});notice('已请求在文件夹中定位产物。',true);}));
   action('下载',()=>download(job,a));
   row.append(body,actions);return row;
 }):[node('p','完成文件核验后，可在这里打开或下载产物。')]);
 $('verification').textContent=job?.verification?.verified ? '文件和原件已核对，报告中的数据与结论仍需复核。' : job?.verification ? job.verification.conflict || (!job.verification.verified && job.verification.limitation?.startsWith('Word ') ? job.verification.limitation : '') || '本轮未通过全部交付检查，请核对执行记录和原件。' : '';
 $('submit-hint').textContent=state.pending?'核对复用原请求编号，不创建第二项任务。':view.blocked?'当前有执行中或待核对的任务，请先处理该任务。':'后台执行时仍可使用普通聊天。';
 $('approval-expired').hidden=!view.expired;updateCountdowns();
 let receipt=state.approvalReceipt;try{receipt||=safeApprovalReceipt(JSON.parse(sessionStorage.getItem('lingbo-team-approval-result')));}catch{}renderApprovalReceipt(receipt?.owner===state.owner?receipt:null);
}
async function refresh(){
 try{if(!state.token){const boot=await request('/bootstrap');state.token=boot.token;state.defaultOwner=boot.sessionId;state.owner||=state.pending?.owner||explicitSession||boot.sessionId;}
  let owner=state.owner,result=await api('/teams/status');if(owner!==state.owner)return;
  if(!state.pending&&!fixedSession&&result.activeSessionId&&owner!==result.activeSessionId&&
    (!state.sessionInitialized||(!state.jobs.length&&!result.jobs.length&&!$('new-task').open))){
    state.owner=result.activeSessionId;owner=state.owner;
    result=await api('/teams/status');if(owner!==state.owner)return;
  }
  state.sessionInitialized=true;
  const incoming=state.loaded && result.jobs.filter(j=>!state.jobs.some(old=>old.id===j.id)).sort((a,b)=>a.createdAt.localeCompare(b.createdAt)).at(-1);
  Object.assign(state,{loaded:true,monitor:result.monitor,online:true,enabled:result.enabled,connected:result.connected,activeSessionId:result.activeSessionId,runtime:result.runtime,jobs:result.jobs.sort((a,b)=>a.createdAt.localeCompare(b.createdAt)),permissions:result.permissions});
  if(state.pending){const found=state.jobs.find(j=>j.requestId===state.pending.id);if(found){state.selected=found.id;state.pending=null;sessionStorage.removeItem('lingbo-team-pending');notice('已找到上次提交的任务。');}}
  if(targetId){
    if(state.jobs.some(j=>j.id===targetId)){state.selected=targetId;state.focusTarget=new URL(location.href).searchParams.get('focus');}
    else notice('当前对话未找到通知对应的任务，请核对对话。');
    targetId=null;
  }else if(!state.selected&&state.jobs.length)state.selected=state.jobs.at(-1).id;
  if (!state.pending && incoming && !state.busy && !$('preview').open) {
    state.selected=incoming.id;
    $('reviewed').checked=false;
  }
  if(result.warning)notice(result.warning);else if(!result.enabled)notice('团队服务尚未启用。你可以继续使用原资料整理入口。');
 }catch(error){state.online=false;state.token='';notice(error.message);}render();
 if(state.focusTarget&&current()&&state.online){
   const target=state.focusTarget;state.focusTarget=null;
   if(target==='review' && current().approvals.length)$('review-approval').click();
   if(target==='delivered' && current().artifacts.length)$('delivery').scrollIntoView({block:'nearest'});
 }
}
async function operation(fn){if(state.busy||!state.online)return;state.busy=true;render();try{await fn();}catch(e){notice(e.message);}finally{state.busy=false;await refresh();}}
$('compose').onsubmit=e=>{e.preventDefault();void operation(async()=>{if(teamWorkspaceState(state.jobs,state.selected).blocked)throw Error('请先处理现有任务；文件审批在“请确认具体动作”中完成。');if(!state.pending){state.pending={id:crypto.randomUUID(),owner:state.owner,data:{rootId:$('roots').value,request:$('task-request').value,outputs:$('outputs').value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean)}};sessionStorage.setItem('lingbo-team-pending',JSON.stringify(state.pending));}const p=state.pending;if(p.owner!==state.owner)throw Error('提交属于另一会话，请先核对会话状态');let result;try{result=await api('/teams/submit',p.data,{requestId:p.id});}catch(error){if([400,409,413,422,503].includes(error.statusCode)){const status=await api('/teams/status');if(!status.jobs.some(j=>j.requestId===p.id)){state.pending=null;sessionStorage.removeItem('lingbo-team-pending');}}throw error;}state.selected=result.task.id;$('new-task').open=false;window.scrollTo(0,0);state.pending=null;sessionStorage.removeItem('lingbo-team-pending');notice();});};
$('grant').onclick=()=>operation(async()=>{await api('/work/permissions',{action:'grant',directory:$('directory').value.trim(),mode:'read',revision:state.permissions.revision});notice('已添加具体资料目录。',true);});
$('cancel').onclick=()=>{const job=current();if(job)void operation(async()=>{await api('/teams/control',{action:'cancel',taskId:job.id,version:job.version});notice('已请求取消，请以下方实际状态为准。');});};
$('reviewed').onchange=()=>render();
$('review-approval').onclick=()=>{const view=teamWorkspaceState(state.jobs,state.selected);if(!view.target)return;state.selected=view.target;$('reviewed').checked=false;render();$('approvals-card').scrollIntoView({block:'start',behavior:'auto'});$('approvals-card').focus({preventScroll:true});};
function switchSession(owner){if(!owner||state.pending)throw Error('请先核对尚未确认的提交，再切换对话');fixedSession=true;state.owner=owner;state.loaded=false;state.selected=null;history.replaceState(null,'','/teams?'+new URLSearchParams({session:owner}));state.jobs=[];$('reviewed').checked=false;notice('已关联所选对话，任务没有转移或重发。');}
$('follow-character').onclick=()=>operation(async()=>{const status=await api('/status');if(!status.activeLingboSessionId)throw Error('角色尚未连接，请先打开角色对话');state.activeSessionId=status.activeLingboSessionId;switchSession(status.activeLingboSessionId);});
$('standalone').onclick=()=>operation(async()=>switchSession(state.defaultOwner));
$('runtime-start').onclick=()=>operation(async()=>{await api('/teams/runtime',{action:'start'});notice('已请求检查并启动，请查看实际运行状态；旧任务不会重发。');});
$('release').onclick=()=>{const job=current();if(job)void operation(async()=>{await api('/teams/control',{action:'confirm_stopped',taskId:job.id,version:job.version,reviewed:$('reviewed').checked});$('reviewed').checked=false;notice('已解除目录占用，没有重放旧任务。');});};
async function download(job,file){try{const response=await api(`/teams/artifact/${job.id}/${encodeURIComponent(file.name)}`,undefined,{raw:true}),url=URL.createObjectURL(await response.blob()),a=node('a');a.href=url;a.download=file.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(e){notice(e.message);}}
$('close-preview').onclick=()=>$('preview').close();
for(const id of ['tools','all']) $(id).onclick=()=>{state.toolsOnly=id==='tools';render();};
for(const [button,section] of [['manage','sessions'],['metrics','system'],['create','new-task']]) {
 $(button).onclick=()=>{const target=$(section);target.open=true;target.scrollIntoView({block:'start'});};
}
try{const pending=JSON.parse(sessionStorage.getItem('lingbo-team-pending'));if(pending&&typeof pending.id==='string'&&pending.data)state.pending=pending;}catch{}
let refreshing=false;async function tick(){if(refreshing||state.busy)return;refreshing=true;try{await refresh();}finally{refreshing=false;}}await tick();setInterval(tick,2000);setInterval(updateCountdowns,1000);
