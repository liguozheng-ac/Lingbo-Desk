import {approvalTime} from './team-workspace-view.mjs';
const codes = new Set(['APPROVAL_RECEIVED','APPROVAL_ACKNOWLEDGED','APPROVAL_UNKNOWN','APPROVAL_LOCAL_EXPIRED','APPROVAL_EXPIRED','APPROVAL_STATE_CHANGED','APPROVAL_ACTION_CHANGED','APPROVAL_UNSUPPORTED','APPROVAL_SESSION_MISMATCH','APPROVAL_UNAVAILABLE','APPROVAL_REJECTED']);
const outcomes = new Set(['sending','acknowledged','unknown','rejected','expired']);
const uuid = value => /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value||'');
const id = value => typeof value==='string'&&/^[A-Za-z0-9_.:-]{1,200}$/.test(value);
export function safeApprovalReceipt(v){if(!v||!uuid(v.reference)||!id(v.owner)||!id(v.taskId)||!outcomes.has(v.outcome)||!codes.has(v.code)||!Number.isFinite(v.at))return null;return {reference:v.reference,owner:v.owner,taskId:v.taskId,outcome:v.outcome,code:v.code,at:v.at};}
export function approvalFeedbackText(r){
 const labels={sending:'正在提交这一项审批，请稍候。',acknowledged:'服务已确认收到这一项决定；文件交付以实际核验状态为准。',unknown:'确认结果暂未查清，请核对下方任务状态；不会自动重复发送。',rejected:'本次审批未成功，未自动重试。',expired:'点击时审批已过期，未发送确认请求。'};
 const reasons={APPROVAL_EXPIRED:'审批已失效，请查看最新状态。',APPROVAL_STATE_CHANGED:'任务状态已变化，请核对最新任务。',APPROVAL_ACTION_CHANGED:'动作内容或目标发生变化，需要重新审阅。',APPROVAL_SESSION_MISMATCH:'这项任务不属于当前对话，请检查对话关联。',APPROVAL_UNAVAILABLE:'团队连接暂不可用。',APPROVAL_UNSUPPORTED:'缺少可用的一次性许可选项。'};
 return `${labels[r.outcome]||'审批状态待核对'}${reasons[r.code]||''}\n参考编号：${r.reference}`;
}
export async function submitApproval({request,owner,task,approval,approved,onReceipt=()=>{},now=()=>Date.now(),reference=crypto.randomUUID()}){
 const receipt={owner,taskId:task.id,reference,outcome:'sending',code:'APPROVAL_RECEIVED',at:now()};
 const report=(outcome,code)=>{Object.assign(receipt,{outcome,code,at:now()});onReceipt({...receipt});};
 if(approvalTime(approval.expiresAt,now()).expired){report('expired','APPROVAL_LOCAL_EXPIRED');return null;}
 report('sending','APPROVAL_RECEIVED');
 try{const result=await request('/teams/approve',{taskId:task.id,approvalId:approval.id,version:task.version,approved},{requestId:reference});if(result.task?.id!==task.id||typeof result.task?.status!=='string'||(result.receipt&&result.receipt.reference!==reference)){report('unknown','APPROVAL_UNKNOWN');return null;}const unknown=result.task?.status==='interrupted'||result.receipt?.outcome==='unknown';report(unknown?'unknown':'acknowledged',unknown?'APPROVAL_UNKNOWN':'APPROVAL_ACKNOWLEDGED');return result;}
 catch(error){const rejected=Number.isInteger(error.statusCode)&&error.statusCode>=400&&error.statusCode<500;report(rejected?'rejected':'unknown',rejected&&codes.has(error.code)?error.code:rejected?'APPROVAL_REJECTED':'APPROVAL_UNKNOWN');return null;}
}
