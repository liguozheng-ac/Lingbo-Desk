import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';

export const presets = [
  {id:'codex', label:'Codex', role:'任务规划与代码分析', managed:true},
  {id:'harness', label:'DeepSeek Harness', role:'文档分析与复核', managed:true},
  {id:'claude', label:'Claude Code', role:'代码审查与推理', bin:'claude-agent-acp', pkg:'@agentclientprotocol/claude-agent-acp', args:[]},
  {id:'gemini', label:'Gemini CLI', role:'长文本分析与研究', bin:'gemini', pkg:'@google/gemini-cli', args:['--acp']},
  {id:'copilot', label:'GitHub Copilot CLI', role:'软件开发与排查', bin:'copilot', args:['--acp','--stdio']},
  {id:'qoder', label:'Qoder CLI', role:'项目分析与开发', bin:'qoder', args:['--acp']},
];

const regular = file => {
  try {return path.isAbsolute(file) && !/^[/\\]{2}/.test(file) && fs.lstatSync(file).isFile();}
  catch {return false;}
};
const suffix = process.platform==='win32'?'.exe':'';
function npmEntry(dir, spec) {
  if(!spec.pkg)return;
  const base=path.join(dir,'node_modules',spec.pkg), manifest=path.join(base,'package.json');
  if(!regular(manifest))return;
  try {
    const pkg=JSON.parse(fs.readFileSync(manifest,'utf8'));
    if(pkg.name!==spec.pkg)return;
    const entry=path.resolve(base,typeof pkg.bin==='string'?pkg.bin:pkg.bin[spec.bin]);
    if(!entry.startsWith(base+path.sep)||!/\.[cm]?js$/i.test(entry)||!regular(entry))return;
    return entry;
  }catch{}
}

// Only local installations can supply commands. Neither the browser nor a model
// may inject argv, environment variables, arbitrary paths or shell wrappers.
export function findAdapter(local, spec, search=process.env.PATH||'') {
  let command,args,entry;
  if(spec.managed){
    const file=path.join(local,'core-executors.dpapi');
    if(!regular(file))return null;
    command=process.execPath;
    args=[path.join(import.meta.dirname,'core-adapter','agent-wrapper.mjs'),spec.id==='codex'?'codex':'dsh',file];
    entry=file;
  }else{
    const bin=spec.bin||spec.id+'-acp';
    const pathsFile=path.join(local,'acp-paths.json');
    let dirs=[path.join(local,'acp-bin'),...search.split(path.delimiter)];
    // Manual pins are local only. A broken pin must not select another program.
    if(fs.existsSync(pathsFile)){
      if(!regular(pathsFile)||fs.statSync(pathsFile).size>16384)return null;
      const pins=JSON.parse(fs.readFileSync(pathsFile,'utf8').replace(/^\uFEFF/,''));
      if(Object.hasOwn(pins,spec.id)){
        const file=pins[spec.id];
        if(typeof file!=='string'||path.basename(file)!==bin+suffix||!regular(file))return null;
        dirs=[path.dirname(file)];
      }
    }
    for(const dir of dirs){
      if(!path.isAbsolute(dir)||/^[/\\]{2}/.test(dir))continue;
      const file=path.join(dir,bin+suffix);
      if(regular(file)){entry=command=file;args=spec.args||[];break;}
      const js=npmEntry(dir,spec);
      if(js){entry=js;command=process.execPath;args=[js,...spec.args];break;}
    }
    if(!entry)return null;
  }
  const stat=fs.statSync(entry);
  const fingerprint=createHash('sha256').update(JSON.stringify([entry,stat.size,stat.mtimeMs,args])).digest('hex');
  return {command,args,fingerprint,location:spec.managed?'沿用本机团队配置':entry};
}

export function parseAgentRequest(text, entries) {
  const input=text.trim().replace(/[。！？!?]+$/u,'');
  if(/^(?:请)?(?:查看|查询|取消)智能体任务(?:进度|结果)?$/.test(input))
    return {action:input.includes('取消')?'cancel':'progress'};
  const match=/^(?:请\s*)?(?:让|交给|派给|调用)\s*([\s\S]+)$/iu.exec(input);
  if(!match)return;
  const aliases={claude:['Claude','克劳德'],gemini:['Gemini'],copilot:['Copilot'],qoder:['Qoder'],harness:['Harness','DSH']};
  const names=entries.flatMap(e=>[e.label,...(aliases[e.id]||[])].map(name=>({name,id:e.id}))).sort((a,b)=>b.name.length-a.name.length);
  for(const {name,id} of names){
    if(!match[1].toLowerCase().startsWith(name.toLowerCase()))continue;
    const rest=match[1].slice(name.length);
    if(/^[a-z0-9_-]/i.test(rest))continue;
    const request=rest.replace(/^[\s，,:：、]+/u,'').trim();
    if(id==='codex'||id==='harness'){
      // Keep the legacy file-team syntax, including "交给 Codex 和 Harness", intact.
      if(!/^(?:单独|独立)/.test(request))return;
    }
    if(!request||/^(?:和|与|以及|跟|一起)/.test(request))return {action:'clarify'};
    return {action:'submit',target:id,request};
  }
}
