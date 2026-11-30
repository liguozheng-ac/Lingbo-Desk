// One-time trusted operator import. JSON and credentials travel via stdin only.
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';
import {windowsCrypt} from '../backend/windows-secret-store.mjs';
import {validateCoreRuntime} from '../backend/executors/core-runtime.mjs';
const workspace=path.resolve(process.argv[2]||process.env.VOICE_AGENT_WORKSPACE||path.join(import.meta.dirname,'../.local/workspace'));
let temporary;
try{
  let input='';for await(const part of process.stdin){input+=part;if(Buffer.byteLength(input)>256*1024)throw Error('Config limit');}
  const config=JSON.parse(input),r=config.runtime,id=v=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(v);
  if(config.version!==2||typeof config.username!=='string'||!config.username||typeof config.password!=='string'||!config.password||config.password.length>4096||!id(config.recipe?.leaderId)||!id(config.recipe?.workerId)||config.recipe.leaderId===config.recipe.workerId||!['leaderModel','workerModel'].every(k=>typeof config.recipe[k]==='string'&&config.recipe[k].length>0&&config.recipe[k].length<300)||config.origin!==`http://127.0.0.1:${r?.port}`)throw Error('Config invalid');
  validateCoreRuntime(r);
  const local=path.join(workspace,'.local');fs.mkdirSync(local,{recursive:true});
  const cipher=await windowsCrypt('protect',Buffer.from(JSON.stringify(config)));
  temporary=path.join(local,'.core-config-'+crypto.randomUUID());fs.writeFileSync(temporary,cipher,{flag:'wx',mode:0o600});fs.renameSync(temporary,path.join(local,'core-connection.dpapi'));temporary=null;
  console.log('团队运行配置已加密保存；下次启动服务时生效。');
}catch{if(temporary)try{fs.unlinkSync(temporary);}catch{}console.error('团队运行配置导入失败；请检查受信配置、专用目录标记、程序校验和 Windows 安全存储。');process.exitCode=1;}
