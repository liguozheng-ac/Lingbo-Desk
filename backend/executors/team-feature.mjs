import fs from 'node:fs';
import path from 'node:path';
import { windowsCrypt } from '../windows-secret-store.mjs';
import { AionCoreClient } from './aioncore-client.mjs';
import { TeamTaskService } from './team-task-service.mjs';
import { WorkspaceCoordinator } from './workspace-coordinator.mjs';
import { CoreRuntime } from './core-runtime.mjs';
import { python } from '../python-runtime.mjs';

export async function createTeamFeature(local, options) {
  const file = path.join(local,'core-connection.dpapi'), directory = path.join(local,'team-tasks');
  const disabled = warning => ({ enabled: false, connected: false, warning,
    ensureAvailable() {
      if (!fs.existsSync(directory)) return;
      for (const name of fs.readdirSync(directory).filter(n=>n.endsWith('.json'))) {
        let job; try { job=JSON.parse(fs.readFileSync(path.join(directory,name),'utf8')); } catch { throw new Error('团队恢复记录无法核对，请先检查团队服务配置'); }
        if (job.runtimeStopped !== true || !['completed','finished','cancelled','failed'].includes(job.status)) throw new Error('尚有未核对的团队任务，请先恢复团队服务并停止外部执行器');
      }
    }, async close(){this.ensureAvailable();} });
  if (!fs.existsSync(file)) return disabled(null);
  let client, service, runtime;
  try {
    if (!fs.lstatSync(file).isFile() || fs.statSync(file).size > 64000) throw new Error('Invalid config');
    const config = JSON.parse((await windowsCrypt('unprotect',fs.readFileSync(file))).toString('utf8'));
    if (![1,2].includes(config.version) || typeof config.password !== 'string' || !config.password || typeof config.username !== 'string' || !config.recipe || !['leaderModel','workerModel'].every(k=>typeof config.recipe[k]==='string' && config.recipe[k].length>0 && config.recipe[k].length<300) || (config.version===2&&config.origin!==`http://127.0.0.1:${config.runtime?.port}`)) throw new Error('Invalid config');
    client = new AionCoreClient({ origin: config.origin, timeoutMs: 10000 });
    service = new TeamTaskService(directory,{...options,client,managed:config.version===2,recipe:config.recipe,coordinator:options.coordinator??new WorkspaceCoordinator({limit:1})});
    let warning=null;
    if(config.version===2)runtime=new CoreRuntime({runtime:config.runtime,client,recipe:config.recipe,username:config.username,password:config.password,python,onUnavailable:()=>service.runtimeUnavailable()});
    const feature = { enabled: true, service, get warning(){return runtime&&runtime.state!=='ready'?runtime.message:warning;}, get runtime(){return runtime?.status||{mode:'external',state:client.status.connected?'ready':'unavailable',message:'外部 Core 连接；Lingbo 不管理其进程'};}, get connected(){return runtime?runtime.ready:client.status.connected;}, ensureAvailable:()=>service.ensureAvailable(),
      restart:async()=>{if(!runtime)throw new Error('外部模式请由部署者管理服务');await runtime.start();return runtime.status;},
      async close(){let failure;try{await service.close();}catch(e){failure=e;}finally{if(runtime)await runtime.close();}if(failure)throw failure;}
    };
    feature.ready = (runtime?runtime.start():client.login({username:config.username,password:config.password})).catch(()=>{warning='团队服务暂未连接，请检查本机连接配置后重启服务';});
    return feature;
  } catch {
    client?.disconnect();
    return disabled('团队服务配置无法安全读取，原文件已保留');
  }
}
