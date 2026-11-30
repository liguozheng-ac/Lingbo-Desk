// Trusted local deployment entry. No credentials or raw upstream errors printed.
import {deployCore} from './executors/core-deployment.mjs';
try{let raw='';for await(const part of process.stdin){raw+=part;if(Buffer.byteLength(raw)>32000)throw Error('Input limit');}const result=await deployCore(JSON.parse(raw));console.log(JSON.stringify(result));}
catch{console.error('团队运行时部署失败。请检查组件清单、已安装执行器、本机服务配置及部署记录；没有自动重试。');process.exitCode=1;}
