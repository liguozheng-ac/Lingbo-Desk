import crypto from 'node:crypto';
const reasons = new Map([
 ['审批状态已变化，请刷新','APPROVAL_STATE_CHANGED'], ['审批已失效，请刷新','APPROVAL_EXPIRED'],
 ['具体动作或目标已经变化，未放行','APPROVAL_ACTION_CHANGED'], ['没有可用的一次性许可选项','APPROVAL_UNSUPPORTED'],
 ['当前会话没有这个团队任务','APPROVAL_SESSION_MISMATCH']
]);
export async function approveWithReceipt({service,connected,owner,value,reference,record=()=>{}}) {
 const ref=/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(reference||'')?reference:crypto.randomUUID(),start=Date.now();
 const emit=(phase,code,statusCode)=>{try{record({type:'team.approval',at:Date.now(),data:{reference:ref,phase,code,statusCode,durationMs:Date.now()-start}});}catch{}};
 emit('received','APPROVAL_RECEIVED',0);
 if(!service||!connected){emit('rejected','APPROVAL_UNAVAILABLE',409);return {statusCode:409,body:{error:{message:'团队连接暂不可用；未自动重试审批。',code:'APPROVAL_UNAVAILABLE',reference:ref}}};}
 try {
  const task=await service.approve(owner,value),unknown=task.status==='interrupted';
  const receipt={reference:ref,outcome:unknown?'unknown':'acknowledged',code:unknown?'APPROVAL_UNKNOWN':'APPROVAL_ACKNOWLEDGED'};
  emit(receipt.outcome,receipt.code,200);return {statusCode:200,body:{task,receipt}};
 } catch(error) {
  const code=reasons.get(error.message)||'APPROVAL_REJECTED',statusCode=Number.isInteger(error.statusCode)&&error.statusCode>=400&&error.statusCode<500?error.statusCode:400;
  emit('rejected',code,statusCode);return {statusCode,body:{error:{message:reasons.has(error.message)?error.message:'审批未完成，请核对任务状态后再操作；未自动重试。',code,reference:ref}}};
 }
}
