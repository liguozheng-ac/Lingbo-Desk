import path from 'node:path'
// Only narrow the model's existing tool list. A route never grants access, launches a
// worker or infers a destination. Explicit provider and file-format limits take priority.
const teamName = /团队|协作组|多智能体|codex|harness|\bdsh\b|チーム|\bteam\b/i
const single = /(?:不要|不用|别|禁止|无需|不交给|不使用|不走).{0,9}(?:团队|协作|codex|harness|\bdsh\b)|仅本地|只在本地|local only|without (?:the )?team/i
const office = /word|excel|powerpoint|office|wps|\b(?:docx?|xlsx?|pptx?)\b|pdf|演示文稿|电子表格|文档排版|幻灯片|スプレッドシート/i
// A rate assumption is evidence in a live task, not a request to simulate one.
const intentText = text=>text.replace(/(?:汇率|价格|成本|预算|计算|演算)假设|假设(?:汇率|条件|值|前提)/gu,'条件')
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
  const scope=inputCounts(input)
  if(scope.length===1 && scope[0]===1)return {target:'work',reason:'单份资料可由普通工作处理'}
  if(selectedNames(input,scope[0])?.length)return {target:'work',reason:'用户点名文件，普通工作只读取指定范围'}
  const review=/交叉核对|交叉复核|矛盾|冲突|修订|版本差异|多版本|cross.?check|reconcil|conflict|照合/i.test(input)
  if(!review && /会议纪要|行动项|简报|摘要|只列交期|提取|摘录|summari[sz]e|extract\b|要約/i.test(input))
    return {target:'work',reason:'普通提取与摘要无需启动团队'}
  const original=/只列原币|仅列原币|不换算|不折算/.test(input)
  if(general||(!original&&(/报价|見積|quotation|quotes?/i.test(input)||conversion.test(input))))return {target:'work',reason:'需要 Office、交互澄清或通用工具'}
  const action=generate.exec(input)
  const target=action&&input.slice(action.index+action[0].length)
  if(available&&cloud&&directory&&target&&named.test(target)&&multi.test(input)
    && !/先别|先看|仅讨论|仅说明|举例|例如|示例|假如|假设|如果|不要|暂不|不用|先不|别执行|不执行|如何|能否|能不能|可以吗|[?？]|do not|don't|how to/i.test(intentText(input)))
    return {target:'team',reason:review?'多资料冲突或修订需要交叉核对':'需要多资料核对，并新建指定的文本文件'}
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
  return '严格按用户指定的输入数量和种类派单。目录里其他文件不是本轮资料，不能把两份材料扩成四份或整个目录。无法确定是哪几份、未指定所需目录或缺少授权时，先向用户询问，不要提交占位任务，也不要把确认授权转交后台。只讨论时不要执行。\n'+routeInstructions(route)
}
function routeInstructions(route){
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
  // A single grant is not a selection. The user must refer to it explicitly.
  if(roots.length===1 && /(?:当前|唯一)(?:已)?授权(?:的)?(?:目录|文件夹)(?:里|中|下|的|[，,。\s]|$)/u.test(input)
      && !/(?:不要|不用|别|排除|不使用|不是|其他|另一个)|[\\/]/u.test(input)
      && !/(?:目录|文件夹).*(?:目录|文件夹)/u.test(input))return roots[0].id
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

// Recognise input quantities, not the number of reports or summaries to create.
const quantities = /(?<![\d一二两三四五六七八九十])([1-9]\d?|[一二两三四五六七八九十])\s*(?:份|个|张|件の|つの)\s*(?:原始|指定的|已有的|供应商|中日文|日文|中文|英文)?(?:报价|材料|资料|文件(?!夹)|文档|清单|合同|表格|订单|見積|資料|ファイル)|\b(both|one|two|three|four|[1-9]\d?)\s+(?:files?|documents?|quotes?|quotations?|lists?|schedules?|contracts?)\b/giu
const numerals={一:1,二:2,两:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9,十:10,both:2,one:1,two:2,three:3,four:4}
function inputCounts(text){
  const result=[]
  let lastEnd=0
  for(const m of text.matchAll(quantities)){
    if(/(?:生成|新建|输出|另存|制作|创建|导出|写成|整理成|汇总成|合并为|create|write|generate)\s*(?:为|成)?\s*$/i.test(text.slice(0,m.index)))continue
    const n=(m[1]||m[2]).toLowerCase()
    const count=numerals[n]??Number(n)
    // Repeating “两份清单” in a constraint is not a second batch of inputs.
    const addition=/(?:和|及|另加|以及|外加|还有|与|并加上|加上|、|\band)\s*$/iu.test(text.slice(lastEnd,m.index))
    if(addition||!result.includes(count))result.push(count)
    lastEnd=m.index+m[0].length
  }
  return result
}
const inputAction=/核对|对比|比较|审核|复核|整理|读取|汇总|导出|提取|分析|校验|比对|归纳|翻译|照合|比較|compare|cross.?check|review|summarize|read\b/i
const localSource=/清单|材料|资料|文件(?!夹)|报价|合同|库存|交期|文档|表格|订单|見積|資料|ファイル|\b(?:files?|documents?|quotes?|quotations?|lists?|schedules?|inventory|contracts?)\b/i
// Only literal file names before the output clause can select a subset. Never
// expand a wildcard, infer a file by its type, or pick the first N in a folder.
function selectedNames(text,count){
  if(!count)return []
  const prefix=text.split(generate)[0]
  if(/排除|不要|除了|以外|除外|except|exclude/i.test(prefix))return []
  const names=[...prefix.matchAll(/(?:^|[\s“「‘"'、,（(：:])([^\\/:*?"<>|\s“”「」‘’'、,()]+?\.(?:txt|md|csv|docx|xlsx|pdf))(?=$|[\s”」’"'、,。)）])/giu)].map(m=>m[1])
  if(!names.length)return []
  // A partial or duplicated list cannot be replaced with all files of the same count.
  return new Set(names).size===count && names.length===count ? names : null
}
export function sourcePlan(raw,roots){
  const text=String(raw||'').normalize('NFKC')
  const counts=inputCounts(text)
  const sourceText=text.split(generate)[0]
  if(!inputAction.test(text)||(!counts.length&&!localSource.test(sourceText))
    ||/先别|仅讨论|仅说明|举例|例如|假如|假设|暂不|先不|别执行|不执行|如何|能否|能不能|可以吗|do not|don't|how to/i.test(intentText(text))
    ||/https?:\/\/|网页|网站|上次任务|产物目录|上传的|已上传|附件|以下内容|下面的内容|粘贴|attached|uploaded/i.test(text)
    ||(!counts.length&&!generate.test(text)&&!/读取|导出|文件夹|目录|^(?:请|帮我|请帮我)?(?:核对|复核|对比|整理|比较)/.test(text)))return null
  const rootId=routingRoot(text,roots)
  if(!rootId)return {question:roots.length
    ?'请在指令里写明要处理的已授权文件夹名和任务要求，再发一次。尚未派单。'
    :'还没有授权资料目录。请在工作台授权具体文件夹，再带上文件夹名和任务要求重新发送。尚未派单。'}
  if(counts.length>1)return {question:'请分别指定每组资料的文件夹和数量，或在工作台只上传本次资料。尚未派单。'}
  const names=selectedNames(text,counts[0])
  if(names===null)return {question:'列出的文件名和资料数量不一致，请逐一用引号标明本次要处理的文件。尚未派单。'}
  return {rootId,count:counts[0],...(names.length?{names}:{})}
}

export function checkSourceRequest(plan,request,rootId){
  if(!plan)return
  if(plan.question)throw Error(plan.question)
  if(rootId!==plan.rootId)throw Error('提交目录与本轮指定的资料目录不一致，未派单')
  if(!plan.count)return
  const counts=inputCounts(String(request).normalize('NFKC'))
  if(counts.some(n=>n!==plan.count)||counts.length>1)
    throw Error('派单中的资料数量与用户指令不一致，请保留原始范围。未派单。')
}

export function checkSourceEntries(entries,count,names){
  if(!count)return entries
  if(names?.length){
    const selected=entries.filter(f=>names.includes(f.name))
    if(selected.length!==count||selected.some(f=>!f.isFile()))
      throw Error('未找到全部指定文件，请核对文件名和目录。未派单。')
    return selected
  }
  if(entries.length!==count||entries.some(f=>!f.isFile()))
    throw Error('本轮指定 '+count+' 份资料，目录内容无法唯一匹配。普通工作可在输出要求之前用引号逐个列出文件名；也可使用独立目录或单独上传。未派单。')
  return entries
}

