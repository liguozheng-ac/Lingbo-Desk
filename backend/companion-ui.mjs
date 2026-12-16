import {request} from './client-api.mjs'
const $=id=>document.getElementById(id)
const el=(tag,text,cls='')=>{const node=document.createElement(tag);node.className=cls;node.textContent=text||'';return node}
const put=(node,...items)=>{node.append(...items);return node}
const btn=(label,click,cls='quiet')=>{const n=el('button',label,cls);n.onclick=click;return n}
const pill=(text,ok=false)=>el('span',text,ok?'pill good':'pill')
const link=(text,url)=>Object.assign(el('a',text,'open'),{href:url})
const tab=location.pathname.slice(1)
const [section,title,intro]=({
  characters:['studio','角色中心','为桌面伙伴选择一种形象。'],
  hub:['hub','任务中心','当前角色会话与本机工作台的任务。点击详情，回到原来的审批与交付入口。'],
  system:['system','系统中心','管理对话偏好、长期记忆和本机连接。']
})[tab]
document.title='Lingbo · '+title;$(section).hidden=false;$('title').textContent=title;$('intro').textContent=intro
let token,busy=false,profile,catalog,chosen,filter='all',last='',rows=[],staged
const api=(path,data)=>request(path,{data,token,timeout:path.startsWith('/studio/')?55000:9500})
const studio=(name,value={})=>api('/studio/'+name,value)
function note(text='',error=false){
  $('alert').className='note'+(error?' error':'');$('alert').textContent=text;$('alert').hidden=!text
}
async function act(fn,loading='正在读取…'){
  if(busy)return
  busy=true;note(loading);$('refresh').disabled=true
  try{
    token||=(await request('/bootstrap')).token
    const result=await fn()
    note(typeof result==='string'?result:'')
  }catch(error){if(error.statusCode===401)token=null;note(error.message,true)}
  finally{busy=false;$('refresh').disabled=false}
}
function picture(src){
  if(!src||!/^data:image\/(webp|png|jpeg);base64,/.test(src))return el('p','暂无预览')
  return Object.assign(el('img'),{src,alt:'角色预览'})
}
function paint(data){
  const poses=data.poses
  $('portrait').replaceChildren(picture(poses.idle))
  const labels={idle:'自然',blink:'闭眼',mouth:'张嘴'}
  $('poses').replaceChildren(...Object.keys(labels).map(key=>{
    const b=btn(labels[key],()=>{$('portrait').replaceChildren(picture(poses[key]));for(const other of $('poses').children)other.setAttribute('aria-pressed',String(other===b))})
    b.disabled=!poses[key];b.setAttribute('aria-pressed',String(key==='idle'));return b
  }))
  $('meta').replaceChildren(put(el('div','','actions'),pill(poses.mouth?'检测到嘴型参数':'未检测到标准嘴型',!!poses.mouth),pill(poses.blink?'支持眨眼参数':'未检测到标准眨眼',!!poses.blink),pill(data.textures+' 张贴图')))
  if(data.warnings)$('meta').append(el('p','资源检查有 '+data.warnings+' 项提示，请核对预览后决定是否使用。','hint'))
}
async function select(item){
  if(!item)return
  if(staged){await studio('discard',{id:staged.id});staged=null}
  chosen=item.id
  for(const tile of $('shelf').children)tile.classList.toggle('selected',tile.dataset.id===chosen)
  $('name').textContent=item.name
  const active=catalog.selected===chosen
  $('selected').textContent=active?'当前使用':item.builtIn?'内置':'本地'
  $('portrait').replaceChildren(picture(item.image));$('poses').replaceChildren();$('meta').replaceChildren()
  const buttons=[btn('检查与预览',()=>act(async()=>paint(await studio('preview',{id:item.id})),'正在加载模型…'))]
  if(!active)buttons.unshift(btn('应用角色',()=>act(async()=>{
    await studio('apply',{id:item.id});await gallery(item.id);return '已切换至 '+item.name
  },'正在切换形象…'),'primary'))
  if(!item.builtIn){
    buttons.push(btn('重命名',()=>act(async()=>{
      const input=el('input');input.maxLength=36;input.value=item.name
      $('meta').replaceChildren(input,btn('确认名称',()=>act(async()=>{await studio('rename',{id:item.id,name:input.value});await gallery(item.id)})))
      input.focus()
    })))
    if(!active)buttons.push(btn('删除',()=>act(async()=>{
      if(!confirm('从本地角色库删除「'+item.name+'」？原始 ZIP 不受影响。'))return
      await studio('remove',{id:item.id});await gallery()
    }),'quiet danger'))
  }
  $('buttons').replaceChildren(...buttons)
}
async function gallery(id){
  profile=await api('/companion')
  if(!profile.stage){
    catalog=null;$('shelf').replaceChildren();$('buttons').replaceChildren();$('poses').replaceChildren();$('meta').replaceChildren()
    $('portrait').replaceChildren(el('p','请先启动带有角色中心的 Lingbo 桌面端，然后刷新。'));$('selected').textContent='角色未连接'
    return
  }
  catalog=await studio('list')
  $('shelf').replaceChildren(...catalog.items.map(a=>{
    const b=btn('',()=>act(()=>select(a)), 'tile')
    b.dataset.id=a.id
    b.append(put(el('div','','art'),picture(a.image)),el('b',a.name),el('small',a.builtIn?'内置 · Live2D':'本机 · Live2D'))
    if(a.id===catalog.selected)b.append(pill('使用中',true))
    return b
  }))
  await select(catalog.items.find(a=>a.id===(id||catalog.selected))||catalog.items[0])
}
function inspect(files){
  if(!files.length)return
  void act(async()=>{
    if(!catalog)throw Error('请连接角色并刷新')
    if(files.some(f=>f.webkitRelativePath))files=files.filter(f=>/\.(?:json|moc3|png|jpg|jpeg|wav|mp3|ogg)$/i.test(f.name))
    else if(files.length!==1||!/\.zip$/i.test(files[0].name))throw Error('请拖入单个 ZIP，或点击「选择文件夹」导入目录。')
    if(!files.length)throw Error('文件夹中未找到模型资源。')
    const form=new FormData(),paths=[]
    if(files.length>500||files.reduce((n,f)=>n+f.size,0)>64*1024*1024)throw Error('请选择不超过 500 个文件、总大小不超过 64 MiB 的模型。')
    for(const f of files){form.append('files',f);paths.push(f.webkitRelativePath||f.name)}
    form.append('paths',JSON.stringify(paths))
    staged=await studio('inspect',form)
    paint(staged);$('name').textContent='导入预览';$('selected').textContent='尚未保存'
    const input=el('input');input.maxLength=36;input.value=paths[0].split('/')[0].replace(/\.zip$/i,'').slice(0,36)
    $('meta').append(el('label','角色名称'),input)
    $('buttons').replaceChildren(btn('保存到本机',()=>act(async()=>{
      const saved=await studio('save',{id:staged.id,name:input.value})
      staged=null;await gallery(saved.id);return '角色已保存。点击「应用角色」进行切换。'
    }),'primary'),btn('放弃',()=>act(()=>gallery())))
    return '预览保留 5 分钟。可切换表情检查模型，不影响当前角色。'
  },'正在本机解析模型并生成预览…')
}
for(const [button,input] of [['zip','zipfile'],['dir','folder']]){
  $(button).onclick=()=>$(input).click()
  $(input).onchange=()=>{inspect([...$(input).files]);$(input).value=''}
}
$('imports').ondragover=e=>{e.preventDefault();$('imports').classList.add('over')}
$('imports').ondragleave=()=>$('imports').classList.remove('over')
$('imports').ondrop=e=>{e.preventDefault();$('imports').classList.remove('over');inspect([...e.dataTransfer.files])}
$('restore').onclick=()=>act(async()=>{
  const id='preset-live2d-lingbo-original-b'
  await studio('apply',{id});await gallery(id);return '已恢复默认形象。'
})
const filters={all:'全部任务',running:'进行中',review:'待审批',paused:'已暂停',done:'已结束',attention:'需核对',cancelled:'已取消'}
function draw(){
  const open=new Set([...document.querySelectorAll('.job details[open]')].map(n=>n.id))
  $('filters').replaceChildren(...Object.entries(filters).map(([id,name])=>{
    const count=id==='all'?rows.length:rows.filter(j=>j.group===id).length
    const b=btn(name+'  '+count,()=>{filter=id;draw()});b.setAttribute('aria-pressed',String(filter===id));return b
  }))
  const filtered=rows.filter(j=>filter==='all'||j.group===filter)
  $('rows').replaceChildren(...filtered.map(j=>{
    const head=put(el('div','','spread'),put(el('div','','actions'),el('span',j.label,'kind'),pill(j.status,j.group==='done')),
      el('small',new Date(j.at).toLocaleString('zh-CN',{hour12:false})))
    const card=put(el('article','','panel job'),head,el('h3',j.title))
    card.dataset.task=j.id
    if(j.stages.length){
      const lane=el('div','','lane')
      for(const s of j.stages){
        const phase=s.phase==='returned'?'已返回':j.group!=='running'?s.phase==='waiting'?'未启动':'未返回':({waiting:'等待接手',running:'处理中',connecting:'连接中'})[s.phase]
        if(lane.childElementCount)lane.append(el('span','→','link'))
        lane.append(put(el('div','','node '+(j.group==='running'||s.phase==='returned'?s.phase:'stopped')),el('small',phase),el('b',s.label)))
      }
      card.append(lane)
    }
    if(j.files.length)card.append(el('p',j.files.join('　·　'),'hint'))
    if(j.result){
      const detail=put(el('details'),el('summary','查看返回内容'),el('pre',j.result))
      detail.id='result-'+j.id;detail.open=open.has(detail.id);card.append(detail)
    }
    card.append(put(el('div','','spread'),el('small',j.group==='done'?'请复核交付内容':''),
      link(j.group==='review'?'审阅具体操作 →':j.files.length?'查看产物 →':'任务详情 →',j.link)))
    return card
  }))
  if(!filtered.length)$('rows').append(el('p','此分类暂无任务。可从工作台整理资料，或到智能体中心派单。','panel'))
}
async function hub(){
  const result=await api('/hub/jobs'),key=JSON.stringify(result.jobs)
  if(last!==key){
    const focus=last===''&&new URLSearchParams(location.search).get('task')
    rows=result.jobs;last=key;draw()
    if(focus){
      const target=[...$('rows').children].find(n=>n.dataset.task===focus)
      if(target){target.style.borderColor='var(--violet)';target.scrollIntoView({block:'nearest'})}
      else note('此任务不在当前会话的近期列表中。')
    }
  }
}
function line(name,text,ok){return put(el('div','','line spread'),el('b',name),pill(text,ok))}
async function system(){
  const [info,status,agents]=await Promise.all([api('/companion'),api('/status'),api('/agents/status')])
  profile=info;$('mode').value=info.mode;$('tone').value=info.tone
  const s=info.stage
  $('health').replaceChildren(line('本机服务','已连接',true),line('桌面角色',s?.model||'未连接',!!s),
    line('麦克风',!s?'状态未知':s.fault?'语音异常':s.mic?'监听已开启':'已关闭',s?.mic&&!s?.fault),
    line('对话模型',status.model?.id==='ollama'?'Ollama · 已选择':status.llm?'DeepSeek · 已配置':'缺少配置',status.llm),
    line('语音识别',status.asr?'已配置':'未配置',status.asr),line('语音合成',status.tts?'已配置':'未配置',status.tts),
    line('文件团队',agents.core?'已连接':'未连接',agents.core),
    ...agents.agents.map(a=>line(a.label,a.enabled?'已启用':a.tested?'已测试 · 未启用':a.detected?a.managed?'有启动配置 · 待验证':'已检测 · 待测试':'未检测到',a.enabled)))
  $('usage').textContent=info.context?'最近一次对话已提供 '+info.context.count+' 条参考记忆，未核验模型是否采用。':'可以说“记住：我的偏好”。仅在你明确要求时保存。'
  $('memories').replaceChildren(...info.memory.slice().reverse().map(m=>put(el('div','','line spread'),el('b',m.title),btn(info.undo===m.id?'撤销保存':'删除',()=>act(async()=>{
    if(!confirm('移除记忆「'+m.title+'」？已有聊天记录不变。'))return
    await api('/personal/memory',{action:'delete',id:m.id,revision:info.revision});await system();return '已移除。'
  }),'quiet danger'))))
  if(!info.memory.length)$('memories').append(el('p','尚无已保存的记忆。'))
}
$('save').onclick=()=>act(async()=>{
  await api('/companion',{mode:$('mode').value,tone:$('tone').value,revision:profile.revision})
  await system();return '已保存，下次对话生效。'
})
const refresh=()=>act(()=>({hub,studio:gallery,system})[section]())
$('refresh').onclick=refresh
void refresh()
if(section==='hub')setInterval(()=>{if(!document.hidden&&!busy)void act(hub,'')},2400)
