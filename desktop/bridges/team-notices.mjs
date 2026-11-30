// Fixed status text only: model output, file content and approval payloads never
// become a proactive instruction. Delivery still uses the shared idle queue.
export function teamTaskNotice(task){
  if(!task||typeof task.id!=='string'||!/^team-[a-f0-9-]{36}$/.test(task.id)||typeof task.sessionId!=='string'||!Number.isInteger(task.version))return null;
  let text;
  if(task.status==='awaiting_approval'&&task.pendingApprovals>0)text='团队任务需要你审阅具体文件动作，请打开团队任务台并关联当前角色对话。';
  else if(task.status==='completed'&&task.deliveryVerified===true)text='团队任务的声明文件已通过核验，可以在团队任务台查看产物；内容质量仍需复核。';
  else if(task.status==='cancelled')text='团队任务已取消；此前已完成的文件操作不会自动撤销。';
  else if(['finished','interrupted','failed'].includes(task.status))text='团队任务尚未完成交付核验，请在团队任务台查看原因。';
  else return null;
  return {key:`${task.id}:${task.version}:${task.status}:${task.approvalRevision||''}`,sessionId:task.sessionId,taskId:task.id,text,notice:{source:'lingbo-team-task',text:`${text} 任务编号 ${task.id}。这是后台状态通知，只简短告知，不执行新任务、工具或记忆写入。`}};
}
