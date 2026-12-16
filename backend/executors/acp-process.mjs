import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import * as acp from '@agentclientprotocol/sdk';
import { startProtocolProcess, withinTime } from '../../runtime/worker-process.mjs';
import { workerEnvironment } from '../../runtime/worker-environment.mjs';

/** Own one stdio ACP runtime and one session. Never falls back from a missing
 * resumed session to a new session or replays an uncertain prompt. The command,
 * argv and environment come from trusted local adapter configuration, not LLM
 * tool arguments. No client filesystem or terminal capabilities are exposed.
 */
export async function openAcpProcess({ command, model, args = [], env = workerEnvironment(), cwd, externalSessionId, signal = new AbortController().signal, onUpdate = () => {}, onPermission = async () => ({ cancelled: true }), diagnosticsDirectory, handshakeTimeoutMs = 15000, closeTimeoutMs = 2000, shutdownMs = 3000, killMs = 2000 } = {}) {
  if (!path.isAbsolute(command || '') || !path.isAbsolute(cwd || '') || !Array.isArray(args) || args.some(x => typeof x !== 'string') || /\.(?:cmd|bat|ps1)$/i.test(command)) throw new Error('ACP 运行时须为明确的可执行文件和参数，不能使用 Shell 命令');
  signal.throwIfAborted();
  const runtime = startProtocolProcess(command,args,{env,cwd,diagnosticsDirectory,shutdownMs,killMs});
  let connection,sessionId,agentInfo,capabilities,busy=false,closing=false,closedPromise;
  const permissions = new Set();
  const cancelPending = () => { for (const cancel of [...permissions]) cancel(); };
  const app=acp.client({name:'lingbo-desk',version:'0.3.8'})
    .onRequest(acp.methods.client.session.requestPermission,async ({params}) => {
      if (closing || signal.aborted || params.sessionId !== sessionId || !busy) return {outcome:{outcome:'cancelled'}};
      const options=(params.options||[]).map(o=>({id:o.optionId,kind:o.kind,label:o.name}));
      let cancel;
      const cancelled=new Promise(resolve=>{cancel=()=>resolve({cancelled:true});permissions.add(cancel);});
      try {
        const detail=Object.fromEntries(Object.entries({title:params.toolCall?.title,input:params.toolCall?.rawInput,locations:params.toolCall?.locations}).filter(([,v])=>v!==undefined));
        const decision=await Promise.race([Promise.resolve(onPermission({sessionId,toolCallId:params.toolCall?.toolCallId,options,detail})),cancelled]);
        const chosen=options.find(o=>o.id===decision?.optionId && ['allow_once','reject_once'].includes(o.kind));
        return {outcome:!closing&&!signal.aborted&&chosen?{outcome:'selected',optionId:chosen.id}:{outcome:'cancelled'}};
      } catch { return {outcome:{outcome:'cancelled'}}; }
      finally { permissions.delete(cancel); }
    })
    .onNotification(acp.methods.client.session.update,({params})=>{
      if (closing || !busy || signal.aborted || params.sessionId!==sessionId) return;
      const u=params.update;
      if(u.sessionUpdate==='agent_message_chunk' && u.content?.type==='text') onUpdate({sessionId,type:'message',text:u.content.text});
      if(['tool_call','tool_call_update'].includes(u.sessionUpdate)) onUpdate(Object.fromEntries(Object.entries({sessionId,type:'tool',id:u.toolCallId,title:u.title,input:u.rawInput,locations:u.locations,status:u.status}).filter(([,v])=>v!==undefined)));
    });
  async function cancel() {
    cancelPending();
    if(sessionId && !closing && !connection?.signal.aborted) await connection.agent.notify(acp.methods.agent.session.cancel,{sessionId});
  }
  const abort=()=>{void cancel().catch(()=>{});};
  async function close() {
    if (closedPromise) return closedPromise;
    closing=true;cancelPending();signal.removeEventListener('abort',abort);
    closedPromise=(async()=>{
      if(sessionId && capabilities?.sessionCapabilities?.close && !connection?.signal.aborted){
        try{await withinTime(connection.agent.request(acp.methods.agent.session.close,{sessionId}),closeTimeoutMs);}catch{}
      }
      connection?.close();runtime.child.stdin.end();
      await runtime.stop();
      if(!runtime.closed)throw new Error('ACP 子进程尚未确认退出');
    })();
    try{return await closedPromise;}catch(error){closedPromise=undefined;throw error;}
  }
  try {
    connection=app.connect(acp.ndJsonStream(Writable.toWeb(runtime.child.stdin),Readable.toWeb(runtime.child.stdout),{maxMessageBytes:2*1024*1024}));
    void connection.closed.then(cancelPending);
    const init=await withinTime(connection.agent.request(acp.methods.agent.initialize,{protocolVersion:1,clientCapabilities:{}}),handshakeTimeoutMs);
    if(init.protocolVersion!==1)throw new Error('Unsupported ACP protocol');
    agentInfo=init.agentInfo;capabilities=init.agentCapabilities||{};signal.throwIfAborted();
    let session;
    if(externalSessionId){
      if(!capabilities.sessionCapabilities?.resume)throw new Error('ACP 执行器不支持恢复该会话');
      session=await withinTime(connection.agent.request(acp.methods.agent.session.resume,{sessionId:externalSessionId,cwd,mcpServers:[]}),handshakeTimeoutMs);
      if(session.sessionId && session.sessionId!==externalSessionId)throw new Error('ACP 恢复返回了不同会话');
      sessionId=externalSessionId;
    }else{
      session=await withinTime(connection.agent.request(acp.methods.agent.session.new,{cwd,mcpServers:[]}),handshakeTimeoutMs);
      if(typeof session.sessionId!=='string'||!session.sessionId)throw new Error('ACP 未返回会话编号');sessionId=session.sessionId;
    }
    const selector=session.configOptions?.find(o=>o.category==='model' && o.type==='select');
    const models=(selector?.options||[]).flatMap(o=>o.options||[o]).map(o=>o.value).filter(x=>typeof x==='string'&& x.length<=180);
    if(model && model!==selector?.currentValue){
      if(!models.includes(model))throw Error('ACP model not advertised');
      await withinTime(connection.agent.request(acp.methods.agent.session.setConfigOption,{sessionId,configId:selector.id,value:model}),handshakeTimeoutMs);
    }
    signal.throwIfAborted();signal.addEventListener('abort',abort,{once:true});
    return {sessionId,agentInfo,capabilities,models,pid:runtime.child.pid,
      async prompt(text){
        if(closing||busy||signal.aborted||typeof text!=='string'||!text.trim())throw new Error('ACP 会话当前不能提交新要求');
        busy=true;
        try{return await connection.agent.request(acp.methods.agent.session.prompt,{sessionId,prompt:[{type:'text',text}]});}
        finally{busy=false;cancelPending();}
      },cancel,close};
  }catch{
    try { await close(); }
    catch { throw Object.assign(new Error('ACP 启动失败且子进程尚未确认停止'), { cleanupIncomplete: true, cleanup: close, cancel }); }
    throw new Error('ACP 初始化或会话恢复失败；未自动新建替代会话或发送任务');
  }
}
