import {createInterface} from 'node:readline';
export class CompatTransport {
 constructor({mode,sendChild,sendParent,teamServer,record=()=>{}}){Object.assign(this,{mode,sendChild,sendParent,teamServer,record});this.pending=new Map();this.canResume=false;}
 async fromCore(v){
  if(v.method&&v.id!==undefined)this.pending.set(v.id,v.method);
  if(this.mode==='dsh'&&v.method==='session/set_mode'){
   this.pending.delete(v.id);
   this.sendParent(v.params?.modeId==='read-only'?{jsonrpc:'2.0',id:v.id,result:{}}:{jsonrpc:'2.0',id:v.id,error:{code:-32602,message:'Lingbo adapter permits only the enforced read-only standing mode'}});return;
  }
  if(this.mode==='dsh'&&v.method==='session/load'&&!this.canResume){this.pending.delete(v.id);this.sendParent({jsonrpc:'2.0',id:v.id,error:{code:-32602,message:'Compatibility recovery unavailable; explicit new context required'}});return;}
  if(['session/new','session/load'].includes(v.method)){
   try{const server=await this.teamServer();if(server){const servers=v.params.mcpServers||[];if(servers.some(s=>s.name===server.name))throw Error('Team server name collision');v={...v,params:{...v.params,mcpServers:[...servers,server]}};this.record({kind:'team-injected',method:v.method});}}
   catch{this.pending.delete(v.id);this.sendParent({jsonrpc:'2.0',id:v.id,error:{code:-32603,message:'Scoped Team MCP initialization failed'}});return;}
   if(this.mode==='dsh'&&v.method==='session/load'){v={...v,method:'session/resume'};this.record({kind:'load-translated-to-resume'});}
  }
  this.sendChild(v);
 }
 fromAgent(v){
  if(v.id!==undefined&&!v.method&&this.pending.has(v.id)){
   const method=this.pending.get(v.id);this.pending.delete(v.id);
   if(this.mode==='dsh'&&method==='initialize'&&v.result){this.canResume=!!v.result.agentCapabilities?.sessionCapabilities?.resume;v={...v,result:{...v.result,agentCapabilities:{...v.result.agentCapabilities,loadSession:this.canResume}}};}
   if(this.mode==='dsh'&&method==='session/load'&&v.error)v={jsonrpc:'2.0',id:v.id,error:{code:-32602,message:'Compatibility recovery unavailable; explicit new context required'}};
  }
  this.sendParent(v);
 }
}
export function bindLines(stream,handler,onError){const reader=createInterface({input:stream,crlfDelay:Infinity});reader.on('line',line=>{if(!line.trim())return;try{Promise.resolve(handler(JSON.parse(line))).catch(onError);}catch{onError();}});return reader;}
