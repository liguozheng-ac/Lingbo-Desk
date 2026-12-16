import fs from 'node:fs';import path from 'node:path';import {createRequire} from 'node:module';import {spawn} from 'node:child_process';
import {workerEnvironment} from '../../../runtime/worker-environment.mjs';
import {resolveCodexPath} from '../codex-path.mjs';
import {ServiceConfig} from '../../service-config.mjs';import {windowsCrypt} from '../../windows-secret-store.mjs';
import {runtimeEnv,callRuntime,ownConversationInTeam} from './runtime-team.mjs';import {CompatTransport,bindLines} from './compat-transport.mjs';

const mode=process.argv[2],configFile=process.argv[3],root=import.meta.dirname,require=createRequire(import.meta.url);
let child,failed=false;
const fatal=()=>{if(failed)return;failed=true;process.stderr.write('Lingbo executor compatibility adapter failed\n');if(child)child.kill('SIGTERM');process.exitCode=1;const timer=setTimeout(()=>process.exit(1),3000);timer.unref();};
try{
  if(!['codex','dsh'].includes(mode)||!configFile||!path.isAbsolute(configFile)||!fs.lstatSync(configFile).isFile()||fs.statSync(configFile).size>64000)throw Error('Config');
  const config=JSON.parse((await windowsCrypt('unprotect',fs.readFileSync(configFile))).toString('utf8'));
  const local=path.dirname(configFile),executors=config.executors,scoped=runtimeEnv(),env={...workerEnvironment()};
  const file=p=>{if(typeof p!=='string'||!path.isAbsolute(p)||!fs.statSync(p).isFile())throw Error('Executable unavailable');return p;};
  let command,args;
  if(mode==='codex'){
    const executable=file(await resolveCodexPath(executors?.codex?.executable));
    command=process.execPath;args=[require.resolve('@agentclientprotocol/codex-acp')];
    Object.assign(env,{CODEX_PATH:executable,INITIAL_AGENT_MODE:'read-only',NO_BROWSER:'1',CODEX_CONFIG:JSON.stringify({'mcp_servers':{},'features.apps':false,'features.multi_agent':false,'developer_instructions':'Lingbo document task. Only the explicitly assigned workspace and supplied Team MCP are authorized. No other projects, websites, accounts or memory. File writes require exact approval. Report tool failures accurately; never fabricate completion.'})});
    if(executors.codex.proxy){const u=new URL(executors.codex.proxy);if(u.protocol!=='http:'||u.hostname!=='127.0.0.1'||!u.port||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw Error('Proxy');Object.assign(env,{HTTPS_PROXY:u.origin,HTTP_PROXY:u.origin});}
  }else{
    command=file(executors?.harness?.executable);file(path.join(path.dirname(command),'resources/app.asar'));
    const cli=path.join(path.dirname(command),'resources/app.asar/dsh/node_modules/@deepseek-ai/dsh-desktop-host/lib/cli.js'),home=path.join(local,'core-agents/harness');fs.mkdirSync(home,{recursive:true});
    const credentials=new ServiceConfig(local,{deepseekKey:'',speech:{asr:{},tts:{keys:{}}}});await credentials.load();const key=credentials.current().deepseekKey;if(!key||credentials.warning)throw Error('Harness credential unavailable');
    args=['--expose-internals',cli,'--profile','acp','--patch',path.join(root,'dsh-team.patch.yml')];
    Object.assign(env,{ELECTRON_RUN_AS_NODE:'1',DSH_HOME:home,DSH_PERMISSION_MODE:'read-only',DEEPSEEK_API_KEY:key});
  }
  child=spawn(command,args,{cwd:process.cwd(),env,windowsHide:true,stdio:['pipe','pipe','pipe']});
  const sendChild=v=>{if(!failed)child.stdin.write(JSON.stringify(v)+'\n');},sendParent=v=>{if(!failed)process.stdout.write(JSON.stringify(v)+'\n');};
  const transport=new CompatTransport({mode,sendChild,sendParent,teamServer:async()=>{
    if(!scoped||!await ownConversationInTeam(scoped))return null;
    const context=await callRuntime('context',undefined,scoped);if(!context.in_team)throw Error('Team context');
    return {name:'aionui-team',command:process.execPath,args:[path.join(root,'team-mcp.mjs')],env:Object.entries(scoped).map(([name,value])=>({name,value}))};
  }});
  bindLines(process.stdin,v=>transport.fromCore(v),fatal);bindLines(child.stdout,v=>transport.fromAgent(v),fatal);
  child.stderr.on('data',()=>{});child.stdin.on('error',fatal);process.stdout.on('error',fatal);child.on('error',fatal);child.on('close',code=>process.exit(failed?1:code??1));
  process.stdin.on('end',()=>child.kill('SIGTERM'));
  for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>child.kill(signal));
}catch{fatal();}
