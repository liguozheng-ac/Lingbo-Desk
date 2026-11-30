import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';
export const digest=file=>crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
export function prepareTeamRuntime({sourceRoot,executable,output}){
  const release=JSON.parse(fs.readFileSync(path.join(sourceRoot,'resources/team-core-release.json'),'utf8'));
  if(fs.existsSync(output))throw Error('团队运行时输出已存在，不能覆盖');
  if(!fs.lstatSync(executable).isFile()||digest(executable)!==release.executableSha256)throw Error('Core 程序不匹配已核实的发行版本');
  fs.mkdirSync(output,{recursive:true});fs.copyFileSync(executable,path.join(output,'aioncore.exe'));
  fs.copyFileSync(path.join(sourceRoot,'resources/licenses/AionCore-LICENSE.txt'),path.join(output,'AionCore-LICENSE.txt'));
  fs.writeFileSync(path.join(output,'manifest.json'),JSON.stringify({...release,format:1,installedExecutorsRequired:true},null,2));return release;
}
export function verifyTeamRuntime(directory){
  const manifest=JSON.parse(fs.readFileSync(path.join(directory,'manifest.json'),'utf8'));
  if(manifest.format!==1||manifest.platform!=='windows-x64'||digest(path.join(directory,'aioncore.exe'))!==manifest.executableSha256||!fs.statSync(path.join(directory,'AionCore-LICENSE.txt')).isFile())throw Error('团队运行时清单核验失败');
  return manifest;
}
