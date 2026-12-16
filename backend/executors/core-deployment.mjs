import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import net from 'node:net';import {execFile} from 'node:child_process';
import {windowsCrypt} from '../windows-secret-store.mjs';import {ServiceConfig} from '../service-config.mjs';import {AionCoreClient} from './aioncore-client.mjs';
import {resolveCodexPath} from './codex-path.mjs';
import {workerEnvironment} from '../../runtime/worker-environment.mjs';import {startWindowsJob} from '../../runtime/windows-job-process.mjs';import {withinTime} from '../../runtime/worker-process.mjs';
const hash=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const objectId=v=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(v);
const regular=p=>{if(typeof p!=='string'||!path.isAbsolute(p)||!fs.lstatSync(p).isFile())throw Error('Missing runtime file');return p;};
async function freePort(){const server=net.createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));const port=server.address().port;await new Promise(r=>server.close(r));return port;}
function bootstrap(executable,args,cwd,env,password){return new Promise((resolve,reject)=>{const child=execFile(executable,args,{cwd,env,windowsHide:true,timeout:20000,maxBuffer:1024*1024},error=>error?reject(Error('Core account initialization failed')):resolve());child.stdin.on('error',()=>{});child.stdin.end(password+'\n');});}

// A one-time deployment into a fresh, dedicated Core profile. Never retry
// mutations after an uncertain response or reuse a partially initialized profile.
export async function deployCore({resources,workspace,codex,harness,leaderModel='gpt-6.1-sol',workerModel='["deepseek-official","deepseek-flash"]'}){
  if(process.platform!=='win32')throw Error('Windows is required');
  resources=path.resolve(resources);workspace=path.resolve(workspace);
  const local=path.join(workspace,'.local'),bundle=path.join(resources,'team-runtime'),service=path.join(resources,'service');
  const node=regular(path.join(resources,'node-runtime/node.exe')),python=regular(path.join(resources,'python/python.exe')),executable=regular(path.join(bundle,'aioncore.exe'));
  const manifest=JSON.parse(fs.readFileSync(path.join(bundle,'manifest.json'),'utf8'));
  const pin=JSON.parse(fs.readFileSync(new URL('../../resources/team-core-release.json',import.meta.url),'utf8'));
  if(manifest.format!==1||manifest.version!==pin.version||manifest.executableSha256!==pin.executableSha256||hash(executable)!==pin.executableSha256)throw Error('Core release mismatch');
  codex={...codex,executable:await resolveCodexPath(codex?.executable)};
  regular(codex.executable);regular(harness?.executable);regular(path.join(path.dirname(harness.executable),'resources/app.asar'));
  if(typeof leaderModel!=='string'||!leaderModel||leaderModel.length>200||typeof workerModel!=='string'||!workerModel||workerModel.length>200)throw Error('Invalid model selection');
  if(codex.proxy){const p=new URL(codex.proxy);if(p.protocol!=='http:'||p.hostname!=='127.0.0.1'||!p.port||p.username||p.password||p.pathname!=='/'||p.search||p.hash)throw Error('Invalid local proxy');}
  regular(path.join(service,'backend/executors/core-adapter/agent-wrapper.mjs'));
  fs.mkdirSync(local,{recursive:true});
  const configFile=path.join(local,'core-connection.dpapi'),adapterFile=path.join(local,'core-executors.dpapi'),dataDirectory=path.join(local,'managed-core'),workDirectory=path.join(local,'core-work'),journal=path.join(local,'core-deployment.json');
  if([configFile,adapterFile,dataDirectory,journal].some(p=>fs.existsSync(p)))throw Error('Deployment already exists; no automatic replacement');
  const credentials=new ServiceConfig(local,{deepseekKey:'',speech:{asr:{},tts:{keys:{}}}});await credentials.load();if(credentials.warning||!credentials.current().deepseekKey)throw Error('Configure the local DeepSeek credential before deployment');
  fs.writeFileSync(journal,JSON.stringify({format:1,status:'preparing',at:new Date().toISOString()}),{flag:'wx',mode:0o600});
  const stage=status=>fs.writeFileSync(journal,JSON.stringify({format:1,status,at:new Date().toISOString()}));
  let job,client,success=false;
  try{
    fs.mkdirSync(dataDirectory);fs.mkdirSync(workDirectory,{recursive:true});fs.writeFileSync(path.join(dataDirectory,'lingbo-managed-runtime.json'),JSON.stringify({kind:'lingbo-managed-core',version:1}));
    fs.writeFileSync(adapterFile,await windowsCrypt('protect',Buffer.from(JSON.stringify({version:1,executors:{codex:{executable:codex.executable,...(codex.proxy?{proxy:codex.proxy}:{})},harness:{executable:harness.executable}}}))),{flag:'wx',mode:0o600});
    const password=crypto.randomBytes(24).toString('base64url')+'aA1!',encryptionSecret=crypto.randomBytes(32).toString('hex'),port=await freePort(),origin='http://127.0.0.1:'+port;
    const env={...workerEnvironment(),AIONUI_ENCRYPTION_SECRET:encryptionSecret};stage('initializing-account');
    await bootstrap(executable,['--data-dir',dataDirectory,'--work-dir',workDirectory,'user','set-password','--password-stdin'],workDirectory,env,password);
    job=startWindowsJob({python,command:executable,args:['--host','127.0.0.1','--port',String(port),'--data-dir',dataDirectory,'--work-dir',workDirectory,'--identity-mode','webui','--managed-resources-mode','bundled','--log-level','warn'],cwd:workDirectory,env,mutex:'Local\\LingboCore-'+crypto.createHash('sha256').update(fs.realpathSync(dataDirectory).toLowerCase()).digest('hex')});
    await withinTime(job.ready,10000);stage('starting-core');
    let ready=false;for(let i=0;i<150;i++){if(job.closed)throw Error('Core exited');try{const r=await fetch(origin+'/api/auth/status',{redirect:'manual',signal:AbortSignal.timeout(500)});await r.body?.cancel();if(r.ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,200));}if(!ready)throw Error('Core startup timeout');
    client=new AionCoreClient({origin,timeoutMs:20000});await client.login({username:'admin',password});
    const agents=[];
    for(const mode of ['codex','dsh']){
      stage('registering-'+mode);
      const custom=await client.createAgent({name:'Lingbo '+mode,command:node,args:[path.join(service,'backend/executors/core-adapter/agent-wrapper.mjs'),mode,adapterFile],env:[],advanced:{behavior_policy:{supports_team:true}}});if(!objectId(custom.id))throw Error('Missing agent receipt');
      await client.checkAgent(custom.id);
      const assistant=await client.createAssistant({name:'Lingbo '+mode,agent_id:custom.id,enabled_skills:[],custom_skill_names:[],defaults:{permission:{mode:'fixed',value:'read-only'},skills:{mode:'fixed',value:[]},mcps:{mode:'fixed',value:[]}}});if(!objectId(assistant.id))throw Error('Missing assistant receipt');
      agents.push({mode,assistantId:assistant.id});
    }
    const catalog=await client.listAssistants();if(agents.some(a=>!catalog.some(c=>c.id===a.assistantId&&c.enabled&&c.team_selectable&&c.agent_status==='online')))throw Error('Executor health failed');
    const config={version:2,origin,username:'admin',password,recipe:{leaderId:agents[0].assistantId,workerId:agents[1].assistantId,leaderModel,workerModel},runtime:{executable,sha256:pin.executableSha256,version:pin.version,port,dataDirectory,workDirectory,encryptionSecret}};
    stage('saving-configuration');fs.writeFileSync(configFile,await windowsCrypt('protect',Buffer.from(JSON.stringify(config))),{flag:'wx',mode:0o600});
    stage('configured');success=true;return {configured:true,version:pin.version,executors:agents.map(a=>a.mode),models:{leader:leaderModel,worker:workerModel},restartRequired:true};
  }catch{stage('interrupted-check-before-retry');throw Error('团队部署未完成，原记录已保留；不会自动重复注册，请核对后使用新的专用目录');}
  finally{client?.disconnect();if(job){try{await job.stop();}catch{stage('cleanup-unconfirmed');throw Error('团队部署进程停止未确认，请先核对');}}if(success)stage('completed');}
}
