import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
const [directory,mode]=process.argv.slice(2);
if(mode==='leaf'){fs.writeFileSync(path.join(directory,'leaf.json'),JSON.stringify({pid:process.pid}));setInterval(()=>{},1000);}
else{const child=spawn(process.execPath,[import.meta.filename,directory,'leaf'],{detached:true,windowsHide:true,stdio:'ignore'});child.unref();fs.writeFileSync(path.join(directory,'root.json'),JSON.stringify({pid:process.pid,child:child.pid}));if(mode==='exit')setTimeout(()=>process.exit(7),1000);else setInterval(()=>{},1000);}
