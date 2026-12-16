import path from 'node:path'
// Only narrow the model's existing tool list. A route never grants access, launches a
// worker or infers a destination. Explicit provider and file-format limits take priority.
const teamName = /团队|协作组|多智能体|codex|harness|\bdsh\b|チーム|\bteam\b/i
const single = /(?:不要|不用|别|禁止|无需|不交给|不使用|不走).{0,9}(?:团队|协作|codex|harness|\bdsh\b)|仅本地|只在本地|local only|without (?:the )?team/i
const office = /word|excel|powerpoint|office|wps|\b(?:docx?|xlsx?|pptx?)\b|pdf|演示文稿|电子表格|文档排版|幻灯片|スプレッドシート/i
const restricted = /浏览器|网页|网址|网站|https?:|脚本|技能|重命名|删除|移动|复制|覆盖|修改|编辑|追加|替换|改写|重写|shell|browser|script|overwrite|delete|rename|edit existing|上書き|削除/i
const conversion = /折算|换算|汇率|兑换|更便宜|比价|价格排名|為替|exchange rate|cheaper/i
const named = /[\p{L}\p{N}_-]+\.(?:md|txt|csv)(?![\w.])/iu
const multi = /对比|比较|交叉|复核|核对|比对|审核|校验|比較|照合|compare|cross.?check|review/i
const generate = /生成|新建|制作|输出|写成|整理成|另存|创建|作成|create|generate|write/i
// An ASR near-miss can invert consent. Never guess which operation was meant.
export function clarifyFileIntent(raw) {
  if(typeof raw!=='string')return '';
  const text=raw.normalize('NFKC').replace(/\s/g,'');
  const operation='(?:修改|改动?|覆盖|删除|删掉|替换|重写|移动)(?:掉|了)?(?:这些|这两份|这份|两份|已有的?)?原(?:件|文件|文档|始文件|始文档)';
  const unclear=new RegExp('[叠跌碟蝶憋鳖]'+operation).test(text);
  const protect=new RegExp('(?:别|不要|不可|不得|禁止|勿|不允许|不能|不)'+operation,'g');
  const rest=text.replace(protect,'');
  if(unclear || ((rest!==text || /只(?:能|允许)?新建|原(?:件|文件)不(?:变|动)|保留原(?:件|文件)/.test(text)) && new RegExp(operation).test(rest)))
    return '我没听清是否要改原件。本轮未执行，请完整重说，例如“只新建报告，保留原件不变”。';
  return '';
}

export function routeTurn(text, {available=false, cloud=false, directory=false, skill=false}={}) {
  const input=String(text||'').normalize('NFKC')
  if (single.test(input)) return {target:'work',reason:'用户指定普通工作或排除团队'}
  const explicit=teamName.test(input)
  const general=skill||office.test(input)||restricted.test(input.replace(/不修改原(?:件|文件)/g,''))
  if(explicit) return {target:'explicit',reason:general?'指定团队的能力可能不足，说明限制并征求改用普通工作的同意':'用户指定执行器'}
  const original=/只列原币|仅列原币|不换算|不折算/.test(input)
  if(general||(!original&&(/报价|見積|quotation|quotes?/i.test(input)||conversion.test(input))))return {target:'work',reason:'需要 Office、交互澄清或通用工具'}
  const action=generate.exec(input)
  const target=action&&input.slice(action.index+action[0].length)
  if(available&&cloud&&directory&&target&&named.test(target)&&multi.test(input)
    && !/先别|先看|仅讨论|仅说明|举例|例如|示例|假如|假设|如果|不要|暂不|不用|先不|别执行|不执行|如何|能否|能不能|可以吗|[?？]|do not|don't|how to/i.test(input))
    return {target:'team',reason:'需要多资料核对，并新建指定的文本文件'}
  return {target:'work',reason:'普通任务或不具备自动团队派单条件'}
}
export function routeTools(tools, route) {
  if(!Array.isArray(tools))return tools
  const auto=route.target==='team'&&['lingbo_team_context','lingbo_submit_team_task'].every(name=>tools.some(t=>t.function?.name===name))
  return tools.filter(t=> {
    const name=t.function?.name
    if(auto)return name!=='lingbo_submit_work'
    if(route.target==='explicit')return true
    return name!=='lingbo_submit_team_task'
  })
}
export function routingHint(route){
  if(route.target==='team')return '本轮自动分工：'+route.reason+'。只有明确要求执行才可调用。先用 lingbo_team_context 核实已授权目录，再用 lingbo_submit_team_task 派发一次。只能使用用户指定的目录与新文件名，目标不明就问清，不得扩大文件范围。提交后向用户简述由 Codex 协调、Harness 执行及选择原因。'
  if(route.target==='explicit')return '本轮：'+route.reason+'。用户指定团队时先核实目标与工具能力，不能静默改用其他执行器。'
  return '本轮普通工作入口：'+route.reason+'。实际需要执行时用 lingbo_submit_work，保留原始币种、汇率和限制；不要推定汇率或用户同意。'
}


// Match a whole output name (including its extension), not an ASCII suffix
// of another filename. Chinese verbs often directly precede the filename.
export function namesOutput(input, name) {
  if (!name) return false
  for (let i=input.indexOf(name);i!==-1;i=input.indexOf(name,i+name.length)) {
    const after=input.slice(i+name.length)
    if (!/[\w.-]$/.test(input.slice(0,i)) && !/^(?:[\w-]|\.[\w-])/.test(after)) return true
  }
  return false
}
export function routingRoot(input,roots){
  const matches=roots.filter(root=>{
    const name=path.basename(root.path).toLowerCase()
    if(name.length<2)return false
    const text=input.toLowerCase()
    for(let i=text.indexOf(name);i!==-1;i=text.indexOf(name,i+1)){
      const before=text.slice(0,i),after=text.slice(i+name.length)
      if(/[\w.-]$/.test(before)||/^[\w.-]/.test(after))continue
      if(/(?:目录|文件夹|路径|[\\/“「'"‘]|^)\s*$/.test(before)||/^\s*(?:目录|文件夹|里|下|中|[\\/”」'"’]|folder|directory)/i.test(after))return true
    }
    return false
  })
  return matches.length===1?matches[0].id:null
}

