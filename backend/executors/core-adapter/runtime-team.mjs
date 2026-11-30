const fields=['AIONUI_BASE_URL','AIONUI_USER_ID','AIONUI_CONVERSATION_ID','AIONUI_RUNTIME_TOKEN'];
export function runtimeEnv(parent=process.env){
  if(!fields.every(k=>typeof parent[k]==='string'&&parent[k]))return null;
  const url=new URL(parent.AIONUI_BASE_URL);
  if(url.protocol!=='http:'||url.hostname!=='127.0.0.1'||!url.port||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw Error('Only loopback Core is allowed');
  return Object.fromEntries(fields.map(k=>[k,parent[k]]));
}
async function request(route,body,env){
  const response=await fetch(env.AIONUI_BASE_URL.replace(/\/$/,'')+route,{method:body===undefined?'GET':'POST',redirect:'manual',headers:{'x-aionui-user-id':env.AIONUI_USER_ID,'x-aionui-conversation-id':env.AIONUI_CONVERSATION_ID,'x-aionui-runtime-token':env.AIONUI_RUNTIME_TOKEN,...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(30000)});
  if(!response.ok){await response.body?.cancel();throw Error('Core scoped request rejected');}
  const reader=response.body.getReader();let size=0;const chunks=[];
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>4*1024*1024){await reader.cancel();throw Error('Core scoped response too large');}chunks.push(Buffer.from(value));}}finally{reader.releaseLock();}
  const value=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(value.success!==true)throw Error('Core scoped request failed');return value.data;
}
export async function ownConversationInTeam(env=runtimeEnv()){
  if(!env)return false;
  const conversation=await request('/api/conversations/'+encodeURIComponent(env.AIONUI_CONVERSATION_ID),undefined,env);
  const extra=typeof conversation.extra==='string'?JSON.parse(conversation.extra):conversation.extra;
  return typeof extra?.teamId==='string'&&!!extra.teamId;
}
export async function callRuntime(route,body,env=runtimeEnv()){
  if(!env)throw Error('Scoped runtime identity is unavailable');if(!['context','call'].includes(route))throw Error('Unsupported Team route');
  return request('/api/runtime/team-tools/'+route,body,env);
}
