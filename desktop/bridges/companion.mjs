import JSZip from 'jszip'
import {useSettings} from '@lingbo/stage-ui/stores/settings'
import {useLingboCardStore} from '@lingbo/stage-ui/stores/modules/lingbo-card'
import {selectableDisplayModels,useDisplayModelsStore} from '@lingbo/stage-ui/stores/display-models'
import {validateLive2DZip} from '@lingbo/stage-ui-live2d'
import {loadLive2DModelPreview} from '@lingbo/stage-ui-live2d/utils/live2d-preview'

const reject=message=>{throw Error(message)}
const validPath=name=>name && name.length<=360 && !/[:\\%?#\x00-\x1f]/.test(name) && !name.split('/').some(p=>!p||p==='..')
const format='live2d-zip'
async function fromUpload(form){
  const files=form.getAll('files')
  if(!files.length||files.length>500)reject('请选择一个 ZIP 或最多 500 个文件的模型目录')
  if(files.length===1&&/\.zip$/i.test(files[0].name))return files[0]
  const names=JSON.parse(form.get('paths')),zip=new JSZip()
  for(const [i,file] of files.entries()){
    if(!validPath(names[i]))reject('目录包含不支持的路径')
    if(/\.(?:json|moc3|png|jpg|jpeg|wav|mp3|ogg)$/i.test(names[i]))zip.file(names[i],file)
  }
  return new File([await zip.generateAsync({type:'blob'})],'avatar.zip')
}

async function inspect(file){
  if(!file||file.size>64*1024*1024)reject('压缩包上限为 64 MiB')
  const zip=await JSZip.loadAsync(file)
  const entries=Object.values(zip.files).filter(f=>!f.dir)
  let bytes=0
  if(entries.length>500)reject('文件过多，请仅保留模型资源')
  for(const f of entries){
    if(!validPath(f.name)||f.unsafeOriginalName?.split('/').includes('..'))reject('模型中包含不安全路径')
    bytes+=f._data.uncompressedSize
    if(!Number.isSafeInteger(bytes)||bytes>128*1024*1024)reject('模型展开后超过 128 MiB')
  }
  const models=entries.filter(f=>/\.model3\.json$/i.test(f.name)&&!f.name.includes('__MACOSX'))
  if(models.length!==1)reject('每次请导入一个含 .model3.json 的 Live2D 模型')
  const model=JSON.parse(await models[0].async('string'))
  const refs=model.FileReferences
  if(!refs?.Moc||!Array.isArray(refs.Textures)||!refs.Textures.length)reject('模型缺少骨架或贴图')
  const paths=[refs.Moc,...refs.Textures,refs.Physics,refs.Pose,refs.UserData,refs.DisplayInfo,
    ...(refs.Expressions||[]).map(e=>e.File),...Object.values(refs.Motions||{}).flat().flatMap(m=>[m.File,m.Sound])]
  if(paths.some(p=>p!=null&&(typeof p!=='string'||!validPath(p))))reject('仅支持模型内的本地资源')
  const report=await validateLive2DZip(file)
  if(report.status==='INVALID')reject('模型校验失败，请检查骨架、贴图与资源路径。')
  const poses={}
  await import('@lingbo/stage-ui-live2d/utils/live2d-zip-loader')
  if(!await loadLive2DModelPreview(file,poses))reject('Cubism 无法渲染该模型，请检查版本和贴图')
  return {poses,textures:refs.Textures.length,warnings:report.issues.length,moc:report.model.moc?.version}
}

async function thumb(src){
  if(!src)return ''
  const image=new Image();image.src=src
  await image.decode()
  const canvas=document.createElement('canvas');canvas.width=160;canvas.height=190
  const scale=Math.min(160/image.width,190/image.height)
  canvas.getContext('2d').drawImage(image,(160-image.width*scale)/2,(190-image.height*scale)/2,image.width*scale,image.height*scale)
  return canvas.toDataURL('image/webp',.85)
}

export function mountCompanion({pinia,chat,sessions,origin,headers,fetch,signal}){
  const models=useDisplayModelsStore(pinia),settings=useSettings(pinia),cards=useLingboCardStore(pinia)
  const badge=document.createElement('div')
  badge.style.cssText='position:fixed;pointer-events:none;z-index:2147483600;top:9px;left:50%;transform:translateX(-50%);font:600 12px/1.6 "Microsoft YaHei";padding:4px 14px;white-space:nowrap;border-radius:20px;background:#fffffff2;color:#6442be;box-shadow:0 2px 10px #42249e21'
  badge.hidden=true;document.body.append(badge)
  let draft,mode='work',stage='',failed=false,timer,expiry
  const clear=()=>{draft=null;clearTimeout(expiry)}
  function read(){
    return {model:settings.stageModelSelectedDisplayModel?.name,mic:!!pinia._s.get('settings-audio-devices')?.listening,
      speaking:!!pinia._s.get('character-speaking')?.nowSpeaking,fault:!!pinia._s.get('voice')?.error}
  }
  const paint=setInterval(()=>{
    const {mic,speaking,fault}=read()
    const phrase=failed?'连接恢复中':fault?'请检查语音':speaking?'正在说话':chat.sending?'思考中':stage==='待审批'||stage==='请核对'?stage:mic?(stage?('正在听 · '+stage):'正在听'):stage
    if(badge.textContent!==phrase||badge.dataset.mode!==mode){
      badge.dataset.mode=mode
      badge.hidden=!phrase;badge.textContent=phrase
      badge.getAnimations().forEach(a=>a.cancel())
      if(phrase&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
        badge.animate([{opacity:0,translate:'0 -4px'},{opacity:1,translate:'0 0'}],{duration:180})
        if(mode==='companion')badge.animate([{scale:1},{scale:1.04}],{delay:180,duration:1550,direction:'alternate',iterations:Infinity})
      }
    }
    badge.style.color=fault?'#b1443d':mode==='companion'?'#b24878':'#6244bb'
  },300)
  async function call(path,data){
    const response=await fetch(origin+'/studio/'+path,{headers:{...headers,'X-Lingbo-Session':sessions.activeSessionId},
      method:data?'POST':'GET',body:data?JSON.stringify(data):undefined,signal:AbortSignal.any([signal,AbortSignal.timeout(15000)])})
    if(!response.ok)throw Error('未连接角色中心')
    return data?response.json():response.formData()
  }
  async function execute({action,id,value}){
    const key=value?.id
    const local=models.displayModels.filter(m=>m.format===format&&!m.cloudOwnerId)
    const model=local.find(m=>m.id===key)
    const name=String(value?.name||'').trim()
    if(['rename','save'].includes(action)&&(!name||name.length>36||/[<>:"/\\|?*\x00-\x1f]/.test(name)))reject('名称需要 1 至 36 个有效字符')
    if(action==='inspect'){
      clear()
      const file=await fromUpload(await call('upload?id='+id))
      const preview=await inspect(file)
      draft={id,file,preview};expiry=setTimeout(clear,300000)
      return {id,...preview}
    }
    if(action==='discard'){if(draft?.id===key)clear();return {}}
    if(action==='save'){
      if(!draft||draft.id!==key)reject('预览已过期，请重新导入')
      const saved=await models.addDisplayModel(format,new File([draft.file],name+'.zip'),draft.preview.poses.idle)
      clear();return {id:saved.id}
    }
    if(action==='list'){
      const items=[]
      for(const m of selectableDisplayModels(local,settings.stageModelSelected))items.push({id:m.id,name:m.name.replace(/\.zip$/i,''),builtIn:m.type==='url',
        image:await thumb(m.previewImage).catch(()=>'')})
      return {items,selected:settings.stageModelSelected}
    }
    if(!model)reject('未找到本机模型，请刷新')
    if(action==='preview'){
      const file=model.type==='file'?model.file:new File([await (await fetch(model.url)).blob()],'preset.zip')
      return inspect(file)
    }
    if(action==='apply'){
      const prev=settings.stageModelSelected
      if(prev!==key){
        try{
          settings.stageModelSelected=key
          if(await cards.setActiveCardDefaultAvatarModel(key)===false)throw Error()
          await settings.updateStageModel()
          if(settings.stageModelSelectedDisplayModel?.id!==key)throw Error()
        }catch{
          settings.stageModelSelected=prev
          await cards.setActiveCardDefaultAvatarModel(prev)
          await settings.updateStageModel()
          reject('角色切换失败，已请求恢复原角色')
        }
      }
      return {id:key}
    }
    if(model.type!=='file')reject('内置角色不可更改')
    if(action==='rename')await models.renameDisplayModel(key,name+'.zip')
    if(action==='remove'){
      if(settings.stageModelSelected===key)reject('请先切换到其他角色')
      await models.removeDisplayModel(key)
    }
    return {}
  }
  async function poll(){
    try{
      const info=await call('pulse',read())
      mode=info.mode;stage=info.stage||'';failed=false
      if(info.command){
        const reply={id:info.command.id}
        try{reply.result=await execute(info.command)}
        catch(e){reply.error=/[\u4e00-\u9fff]/.test(e.message)?e.message:'本地模型处理失败，请确认 ZIP 格式和模型文件是否完整'}
        await call('reply',reply)
      }
    }catch{failed=true}
    if(!signal.aborted)timer=setTimeout(poll,failed?3200:1100)
  }
  signal.addEventListener('abort',()=>{clear();clearTimeout(timer);clearInterval(paint);badge.remove()},{once:true})
  void poll()
}
