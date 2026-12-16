import {request} from './client-api.mjs';

const focus=new URL(location.href).searchParams, fixedOwner=focus.get('task')&&focus.get('session');
const $=id=>document.getElementById(id);
const el=(tag,text='',cls='')=>{const n=document.createElement(tag);n.className=cls;n.textContent=text;return n;};
const put=(node,...children)=>{node.append(...children);return node;};
const btn=(label,fn,cls='quiet')=>{
  const b=el('button',label,cls);b.type='button';b.onclick=fn;return b;
};
const options=(values,selected)=>values.map(([value,text])=>new Option(text,value,false,value===selected));
const brands=new Set(['codex','harness','claude','gemini','copilot','qoder']);
function logo(a){
  const frame=el('div','','round');
  if(!brands.has(a.id)){frame.textContent=Array.from(a.label)[0];return frame;}
  const img=el('img');img.alt='';img.src='/agent-icons/'+a.id+'.svg';
  return put(frame,img);
}
const member=id=>state.agents.find(a=>a.id===id)||{id,label:'未知成员'};
const active=status=>['queued','starting','running','cancel_requested'].includes(status);
function flow(stages,status){
  const lane=el('div','','lane');
  stages.forEach((a,i)=>{
    const role=stages.length===1?'处理':i?'复核':'初稿';
    const ended=status&&!active(status)&&a.phase!=='returned';
    const phase=ended?'stopped':a.phase||'preview';
    const text=({preview:enabled(a),waiting:'等待接手',connecting:'连接中',running:'进行中',returned:'已返回',
      stopped:a.phase==='waiting'?'未启动':status==='cancelled'?'已取消':'未返回'})[phase];
    if(i)lane.append(el('span','→','link'));
    const words=put(el('div'),el('small',role+' · '+text),el('b',a.label));
    lane.append(put(el('div','','node '+phase),logo(a),words));
  });
  return lane;
}
let running=false;
const enabled=a=>a.enabled?'已启用':a.tested?'已停用':a.detected?'待测试':'待配置';
const pill=(text,ok,maybe)=>el('span',text,'pill'+(ok?' good':maybe?' wait':''));
const clock=date=>new Date(date).toLocaleString('zh-CN',{hour12:false});
let token,owner,boot,state,busy=false,polling=false,epoch=0,lastJobs='',pending=null;
const api=(url,data,requestId)=>request('/agents/'+url,{token,owner,data,requestId,timeout:45000});
function message(text,error=false){
  const n=$($('dialog').open?'problem':'message');n.hidden=!text;n.textContent=text;n.className=error?'note error':'note';
}
async function act(fn){
  if(busy)return;
  busy=true;epoch++;message('');
  try{await fn();}
  catch(error){message(error.message,true);}
  finally{busy=false;}
}
function voiceHint(){
  const target=[...state.agents,...state.teams].find(x=>x.id===$('target').value);
  $('dispatch-path').replaceChildren(...(target?[flow((target.members||[target.id]).map(member))]:[]));
  if(!target){$('example').textContent='请先配置智能体';return;}
  const voice=target.members?target.members.every(id=>state.agents.find(a=>a.id===id)?.voice):target.voice;
  $('example').textContent=voice?'语音示例：让'+target.label+(target.managed?'单独':'')+'分析这段话…':'语音派单需单独开启';
}
function render(){
  $('core').replaceWith(Object.assign(pill(state.core?'团队服务已连接':'团队服务未连接',state.core),{id:'core'}));
  $('counts').textContent=state.agents.filter(a=>a.enabled).length+' / '+state.agents.length+' 已启用';
  $('list').replaceChildren(...state.agents.map(a=>{
    const icon=logo(a);
    const details=put(el('div'),el('h3',a.label),el('p',a.role));
    if(a.enabled)details.append(el('p',a.model||'使用客户端默认模型','model'));
    const status=pill(enabled(a),a.enabled,a.detected&&!a.tested);
    const note=a.voice?'语音与文字':a.enabled?'仅文字':a.tested?'已测试':a.detected?'请确认程序':'未检测到适配器';
    return put(el('article','','panel agent'),put(el('div','','row'),icon,details),
      put(el('div','','spread'),put(el('div','','actions'),status,el('span',note,'sub')),btn(a.detected?'管理':'接入',()=>manage(a))));
  }));
  $('groups').replaceChildren(...state.teams.map(team=>{
    const choose=btn('交给这组',()=>{
      $('target').value=team.id;voiceHint();$('task').focus();
    });
    choose.disabled=!team.enabled||!!state.warning;
    return put(el('article'),put(el('div','','spread'),el('h3',team.label),pill(team.enabled?'可派单':'成员未就绪',team.enabled)),
      flow(team.members.map(member)),put(el('div','','actions'),choose,btn('编辑',()=>add(true,team)),btn('移除小组',()=>remove(team),'quiet danger')));
  }));
  if(!state.teams.length)$('groups').append(el('p','可以提前保存组合。两名成员都启用后才能派单。','note'));
  const targets=[...state.agents,...state.teams].filter(a=>a.enabled);
  const list=targets.length?targets.map(t=>[t.id,(t.members?'小组 · ':'')+t.label]):[['','暂无可用智能体']];
  $('target').replaceChildren(...options(list,$('target').value));
  $('target').disabled=$('submit').disabled=!targets.length||!!state.warning;voiceHint();
  $('owner').textContent=owner===boot.sessionId?'本地工作台会话':'当前角色会话';
  renderJobs(state.jobs);
  if(state.warning)message(state.warning,true);
}
function renderJobs(jobs){
  const key=JSON.stringify(jobs);if(lastJobs===key)return;
  lastJobs=key;running=jobs.some(j=>active(j.status));
  const expanded=new Set([...$('jobs').querySelectorAll('details[open]')].map(d=>d.id));
  $('jobs').replaceChildren(...jobs.map(j=>{
    const head=put(el('div','','spread'),el('h3',j.label),pill(j.state,j.status==='finished',!!j.error));
    const meta=put(el('div','','row'),el('small',clock(j.createdAt)));
    const action=(action,reviewed=false)=>act(async()=>{
      await api('control',{taskId:j.id,version:j.version,action,reviewed});await refresh();
    });
    if(['queued','starting','running'].includes(j.status))meta.append(btn('取消任务',()=>action('cancel'),'quiet danger'));
    if(j.quarantined)meta.append(btn('核对中断',()=>{
      if(confirm('请在原客户端核对任务与文件，确认原进程已停止。解除后不会自动重试，是否继续？'))action('confirm_stopped',true);
    }));
    const d=put(el('details'),el('summary',j.request),el('p',j.steps.join('  →  ')));
    d.id=j.id;d.open=expanded.has(j.id)||j.id===focus.get('task');
    if(j.result)d.append(el('pre',j.result));
    const item=put(el('article'),head,meta);
    if(j.stages?.length)item.append(flow(j.stages,j.status));
    item.append(d);
    if(j.error)item.append(el('p',j.error,'note error'));
    return item;
  }));
  if(focus.has('task')){const target=$(focus.get('task'));if(target?.tagName==='DETAILS'){target.scrollIntoView({block:'center'});focus.delete('task');}}
  if(!jobs.length)$('jobs').append(el('p','暂无派单记录'));
}
async function refresh(){
  if(!boot){
    boot=await request('/bootstrap');token=boot.token;owner=fixedOwner||boot.sessionId;
  }
  const id=++epoch;
  let latest=await api('status');if(id!==epoch)return;
  if(!fixedOwner&&latest.activeSessionId&&latest.activeSessionId!==owner&&!pending&&!$('task').value.trim()){
    owner=latest.activeSessionId;latest=await api('status');if(id!==epoch)return;
  }
  state=latest;render();
}
function modal(title){
  $('fields').replaceChildren();$('buttons').replaceChildren();$('problem').hidden=true;
  $('editor').onsubmit=e=>e.preventDefault();$('title').textContent=title;
  if(!$('dialog').open)$('dialog').showModal();
}
function field(text,node){
  node.id='field-'+$('fields').childElementCount;
  const label=el('label',text);label.htmlFor=node.id;$('fields').append(label,node);return node;
}
function checkbox(text,value){
  const input=el('input');input.type='checkbox';input.checked=!!value;
  const label=el('label');label.append(input,' '+text);$('fields').append(label);return input;
}
function commit(title,data){
  const b=el('button',title,'primary');$('buttons').append(b);
  $('editor').onsubmit=e=>{e.preventDefault();save(data());};
}
function save(data){
  return act(async()=>{
    const test=data.action==='probe';
    if(test)message('正在创建测试会话，请稍候。不会发送任务。');
    const result=await api('config',{...data,revision:state.revision});
    state=result;render();
    if(test){manage(state.agents.find(a=>a.id===data.id));message('会话测试通过。确认使用范围后再启用。');}
    else{$('dialog').close();message('已保存。');}
  });
}
function remove(item){
  if(confirm('移除「'+item.label+'」？历史任务会保留。'))save({action:'remove',id:item.id});
}
function manage(a){
  modal(a.label+' · 连接管理');
  const support=a.managed?'复用本机文件团队的启动配置。这里的开关只管理独立文本任务。':
    '检测系统 PATH 和 Lingbo 数据目录的 .local/acp-bin。需要 '+a.bin+'.exe'+(a.pkg?' 或已安装的 '+a.pkg:'')+'，请先在原客户端登录。';
  $('fields').append(el('p',support),el('div',a.location||'尚未检测到可用程序','note'),
    el('p','仅测试你信任的程序。连接测试会启动本机程序并新建 ACP 会话，可能留下记录。测试后需重新启用。'));
  if(a.id==='gemini')$('fields').append(el('p','Gemini CLI 正在迁移至 Antigravity。此处仅检测兼容的 Gemini CLI，不会自动替换程序。','note'));
  if(!a.managed)$('fields').append(el('p','指定程序路径可在 .local/acp-paths.json 添加映射，例如 '+JSON.stringify({[a.id]:'D:/Apps/'+a.bin+'.exe'})+'。保存后重新检测。'));
  if(a.detected)$('fields').append(btn(a.tested?'重新测试':'测试连接',()=>{
    if(confirm('确认启动以上程序并新建测试会话？'))save({action:'probe',id:a.id,location:a.location,confirm:true});
  }));
  if(a.tested){
    $('fields').append(el('p','最近会话测试  '+clock(a.checked)+' · 不代表实际推理成功'));
    const select=field('模型',el('select'));
    select.append(...options([['','使用客户端默认模型'],...a.models.map(m=>[m,m])],a.model));
    const on=checkbox('启用文本派单',a.enabled);
    const voice=checkbox('允许角色通过语音或聊天直接派单',a.voice);
    const update=()=>{voice.disabled=!on.checked;if(!on.checked)voice.checked=false;};on.onchange=update;update();
    $('fields').append(el('p','内容会发给所选服务，可能消耗额度。Lingbo 不提供文件、终端工具，拒绝 ACP 授权请求。第三方程序仍拥有当前 Windows 用户权限。','note'));
    commit('保存设置',()=>({action:'configure',id:a.id,enabled:on.checked,voice:voice.checked,model:select.value}));
  }
  if(a.id.startsWith('custom-'))$('buttons').prepend(btn('移除',()=>remove(a),'quiet danger'));
  if(!a.detected)$('buttons').append(btn('重新检测',()=>act(async()=>{await refresh();manage(state.agents.find(i=>i.id===a.id));})));
}
function add(team,existing){
  modal(existing?'编辑双人小组':team?'创建双人小组':'添加 ACP 智能体');
  const label=field(team?'小组名称':'显示名称',el('input'));label.maxLength=24;label.required=true;label.placeholder=team?'例如，产品评审组':'例如，Research';
  if(team){
    if(existing)label.value=existing.label;
    const members=['初稿成员','复核成员'].map((name,i)=>{
      const select=field(name,el('select'));select.append(...options(state.agents.map(a=>[a.id,a.label+' · '+enabled(a)]),existing?.members[i]||state.agents[i].id));return select;
    });
    const preview=el('div','','preview');
    const update=()=>{
      const same=members[0].value===members[1].value;
      preview.replaceChildren(same?el('p','请选择两位不同的成员。','note error'):flow(members.map(n=>member(n.value))));
      $('buttons').querySelector('button').disabled=same;
    };
    members.forEach(select=>select.onchange=update);
    $('fields').append(preview,btn('⇄ 交换顺序',()=>{
      [members[0].value,members[1].value]=[members[1].value,members[0].value];update();
    }));
    $('fields').append(el('p','复核成员会收到任务文字与第一位成员的初稿。允许语音时可说“让产品评审组分析这段反馈”。','note'));
    commit('保存小组',()=>({action:'team',id:existing?.id,label:label.value,members:members.map(a=>a.value)}));
    update();
  }else{
    const id=field('程序标识',el('input'));id.required=true;id.placeholder='research';id.pattern='[a-z][a-z0-9-]{1,23}';
    $('fields').append(el('p','适用于可直接启动的 ACP stdio 程序。例如，填写 research 后将检测 research-acp.exe。请预先放入 .local/acp-bin 或 PATH。这里不接受命令行或密钥。','note'));
    commit('添加',()=>({action:'add',id:id.value,label:label.value}));
  }
}
$('close').onclick=()=>{if(!busy)$('dialog').close();};
$('dialog').oncancel=e=>{if(busy)e.preventDefault();};
$('target').onchange=voiceHint;
$('team').onclick=()=>{if(state)add(true);};$('add').onclick=()=>{if(state)add(false);};$('refresh').onclick=()=>act(refresh);
$('send').onsubmit=e=>{
  e.preventDefault();
  const data={target:$('target').value,request:$('task').value.trim()};
  if(!data.request)return;
  void act(async()=>{
    if(!pending||pending.body!==JSON.stringify(data))pending={body:JSON.stringify(data),id:crypto.randomUUID()};
    const job=await api('submit',data,pending.id);
    pending=null;$('task').value='';await refresh();message('任务已接收 · '+job.state);
  });
};
async function poll(){
  if(busy||polling||$('dialog').open||document.hidden)return;
  polling=true;
  try{
    if(!state)await refresh();
    else{
      const id=epoch;const data=await api('status?updates');
      if(id!==epoch||busy||$('dialog').open)return;
      if(data.revision!==state.revision||data.core!==state.core||(!fixedOwner&&!pending&&!$('task').value.trim()&&data.activeSessionId&&data.activeSessionId!==owner))await refresh();
      else renderJobs(data.jobs);
    }
  }catch(error){if(error.statusCode===401){boot=state=null;}message(error.message,true);}
  finally{polling=false;}
}
async function monitor(){
  await poll();
  setTimeout(monitor,running?750:3000);
}
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void poll();});
void monitor();
