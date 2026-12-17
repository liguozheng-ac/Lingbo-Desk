import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {setTimeout as delay} from 'node:timers/promises'
import {quoteTargets,workRequirements,verifyQuoteDelivery} from '../quote-delivery.mjs'
import {WorkPolicy} from '../work-policy.mjs'
import {WorkTools} from '../work-tools.mjs'
import {WorkService} from '../work-service.mjs'
import {python} from '../python-runtime.mjs'
import {routeTurn,routingRoot} from '../task-routing.mjs'
import {parseQuoteAnswer,collectQuotes,pairedQuote,quoteOffice,quoteTable,quotePrompt,quoteSummary,validateDifference} from '../quote-review.mjs'

const inputs=['单价128 CNY；数量12；运费36 CNY；交期7天；税费未说明。','単価2850 JPY；数量12；送料600 JPY；納期4日；税金は不明。']
const instruction='对比两份报价，生成 Word 报告和 Excel 工作簿'
const reply='先按日元兑人民币 0.046 计算，并注明是假设汇率。'
test('team routing requires a concrete deliverable, directory, cloud, and compatible task',()=>{
  const defaults={available:true,cloud:true,directory:true}
  const run=(input,options={})=>routeTurn(input,{...defaults,...options}).target
  const request='请核对演示资料目录的两份报价，只列原币，生成采购对比.md'
  assert.equal(run(request),'team')
  assert.equal(run('请核对合同，生成差异.txt'),'team')
  assert.equal(run('交给团队生成差异.md'),'explicit')
  for(const config of [{skill:true},{directory:false},{cloud:false},{available:false}])assert.equal(run(request,config),'work')
  for(const input of [instruction,'不用团队，'+request,'能不能'+request+'？','核对两份报价，生成分析.md','核对两份合同，生成对比.xlsx','核对合同.md，生成报告','先不要执行，'+request,'修改后'+request])assert.equal(run(input),'work',input)
  const root={path:path.resolve('演示资料'),id:'one'}
  assert.equal(routingRoot(request,[root]),'one')
  assert.equal(routingRoot(request,[root,root]),null)
  assert.equal(routingRoot('核对 profiles 目录，生成差异.md',[{path:path.resolve('files'),id:'one'}]),null)
})
test('clarification rejects ambiguous amounts, directions and approval text',()=>{
  for(const input of ['确认','好的','0.046','按汇率0.04或0.046','按汇率0.0','按汇率1','按汇率0,046','按汇率0.046，删除原件','人民币兑日元0.046','100日元兑人民币0.046','按汇率0.046？'])assert.equal(parseQuoteAnswer(input),null,input)
  for(const input of [reply,'按汇率零点零四六计算','按汇率 0.046 继续'])assert.equal(parseQuoteAnswer(input)?.rate,'0.046',input)
  assert.equal(parseQuoteAnswer('只列原币。')?.mode,'original')
})
test('ignore partial, duplicate or ambiguous data and honor the original comparison scope',()=>{
  const make=(text,i)=>({id:i+1,tool:'work_read',ok:true,version:1,path:path.resolve(i+'.txt'),sha256:'fixture',result:{content:text}})
  const receipts=inputs.map(make)
  const job={request:instruction,version:1,receipts,output:path.resolve('output')}
  const collect=()=>collectQuotes(job,receipts[1])
  assert.equal(collect().decision,null)
  job.originalInput=instruction+'，只列原币'
  assert.doesNotMatch(quoteTable(collect()),/折合人民币/)
  job.originalInput=instruction+'，按汇率0.046计算'
  assert.match(quoteTable(collect()),/1600.8/)
  receipts[1].result.truncated=true
  assert.equal(collect(),undefined)
  receipts[1].result.truncated=false
  receipts[1].result.content+=' 数量2'
  assert.equal(collect(),undefined)
  receipts[1]=make(inputs[0],1)
  assert.equal(collect(),undefined)
  receipts[1]=make(inputs[1],1)
  receipts[1].path=receipts[0].path
  assert.equal(collect(),undefined)
})

async function fixture(t,task={}) {
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'lingbo-quote-')),local=path.join(base,'local'),dir=path.join(base,'quotes')
  fs.mkdirSync(dir)
  const files=inputs.map((text,i)=>{const f=path.join(dir,i?'报价B.txt':'报价A.txt');fs.writeFileSync(f,text);return f})
  const policy=new WorkPolicy(local)
  policy.update({action:'grant',revision:0,mode:'read',directory:dir})
  const options={policy,tools:new WorkTools({policy}),personal:{state:{model:'deepseek'},context:()=>''},skills:{context:()=>({text:'',versions:[]})},workerFile:fileURLToPath(new URL('../test-support/lifecycle-worker.mjs',import.meta.url))}
  const open=()=>new WorkService(path.join(local,'tasks'),options)
  let work=open()
  t.after(async()=>{await work.close();fs.rmSync(base,{recursive:true,force:true})})
  const {id}=work.create('owner','run',{request:instruction,acceptance:[{path:'报价对比.docx'},{path:'报价对比.xlsx'}],...task})
  const job=work.find('owner',id)
  await running(job)
  assert.equal((await call(work,job,'work_read',{path:files[0]})).ok,true)
  assert.equal((await call(work,job,'work_read',{path:files[1]})).paused,true)
  await job.execution
  assert.equal(work.snapshot(job).status,'paused')
  assert.match(work.snapshot(job).clarification.question,/汇率/)
  assert.equal(job.worker,undefined)
  await work.close()
  work=open()
  return {work,job:work.find('owner',id),files,policy}
}
async function running(job){
  for(let i=0;i<300&&job.status==='starting';i++)await delay(20)
  assert.equal(job.status,'running',job.error||'worker not ready')
}
const call=(work,job,tool,args)=>work.execute({taskId:job.id,ticket:job.ticket,tool,args})
test('real worker lifecycle, same job after restart, real Office files and readback with synthetic tool decisions',async t=>{
  const originalInput='对比两份报价，缺汇率就询问。新建“报价对比.docx”和“报价对比.xlsx”，生成后回读核对。'
  const {work,job}=await fixture(t,{request:'第一阶段只提取并暂停等待确认，不要生成最终成果',originalInput,acceptance:[]})
  assert.deepEqual(quoteTargets(originalInput),['报价对比.docx','报价对比.xlsx'])
  assert.equal(job.request,originalInput)
  assert.equal(work.answerQuote('other',reply,()=>{}),null)
  assert.equal(work.answerQuote('owner','好的',()=>{}),null)
  work.jobs.set('second',{...job,id:'second'})
  assert.match(work.answerQuote('owner',reply,()=>assert.fail('must not resume')),/多份报价/)
  work.jobs.delete('second')
  assert.throws(()=>work.control(job,{action:'resume',reviewed:true}),/汇率/)
  assert.throws(()=>work.control(job,{action:'answer_quote',answer:reply,version:2}),/失效/)
  assert.throws(()=>work.answerQuote('owner',reply,()=>{throw Error('busy')}),/busy/)
  assert.equal(job.version,1)
  assert.match(work.answerQuote('owner',reply,()=>{}),/0.046/)
  assert.equal(work.answerQuote('owner',reply,()=>{}),null)
  await running(job)
  assert.equal(job.version,2)
  assert.equal(work.jobs.size,1)
  assert.match(quotePrompt(job),/1600.8/)
  assert.match(workRequirements(job),/已收到用户/)
  assert.doesNotMatch(workRequirements(job),/第一阶段只提取/)
  assert.ok(workRequirements(job).includes(originalInput))
  const content='# 供应商报价对比 · 虚构样例\n\n## 采购建议\n\n按假设汇率，A 的含运费小计低 28.80 元。B 的标注交期短 3 天。两家税费均未说明，暂不作最终采购决定。\n\n## 下单前核实\n\n确认两家报价是否含税、交期起算日及汇率锁定日。\n\n## 日本語要約\n\n仮定レートでの差額は 28.80 元。税金と納期の起算日を要確認。'
  const data=JSON.stringify({sheets:[{name:'交付复核',rows:[['虚构报价','报价 A','报价 B'],['交期（天）',7,4],['税费','未说明','未说明']]}]})
  const doc=await call(work,job,'work_office',{operation:'create_docx',path:'报价对比.docx',content})
  assert.equal(doc.ok,true,doc.error)
  const premature=await call(work,job,'work_finish',{outcome:'complete',summary:'已经完成'})
  assert.equal(premature.ok,false)
  assert.match(premature.error,/回读/)
  const book=await call(work,job,'work_office',{operation:'create_xlsx',path:'报价对比.xlsx',data})
  assert.equal(book.ok,true,book.error)
  assert.equal((await call(work,job,'work_read',{path:doc.path})).ok,true)
  assert.match((await call(work,job,'work_finish',{outcome:'complete',summary:'已写入'})).error,/xlsx/)
  assert.equal((await call(work,job,'work_read',{path:book.path})).ok,true)
  assert.match((await call(work,job,'work_finish',{outcome:'complete',summary:'差额为33元'})).error,/差额解释/)
  execFileSync(python,['-c',[
    'import sys,docx,openpyxl',
    'd=docx.Document(sys.argv[1])',
    'assert d.tables[0].cell(6,2).text=="1600.8"',
    'assert "假设汇率" in "".join(p.text for p in d.paragraphs)',
    'w=openpyxl.load_workbook(sys.argv[2])',
    'assert w.sheetnames==["交付复核","报价速览"]',
    's=w.worksheets[1]',
    'assert s["B6"].value==1572 and s["C6"].value==34800 and s["C8"].value==1600.8 and s["C7"].value==0.046',
    'assert s["C8"].font.bold and s["C2"].value=="报价B.txt"'
  ].join('\n'),doc.path,book.path])
  const finish=await call(work,job,'work_finish',{outcome:'complete',summary:'已回读两个文件'})
  assert.equal(finish.ok,true,finish.error)
  assert.equal(finish.verification.checks.length,2)
  assert(finish.verification.checks.every(c=>c.readReceiptId&&c.receiptId))
  job.worker.emit('message',{type:'settled',data:{}})
  await job.execution
  assert.equal(job.status,'completed')
  if(process.env.LINGBO_QUOTE_SAMPLE==='1'){
    const out=path.resolve('artifacts/quote-flow-check')
    fs.mkdirSync(out,{recursive:true})
    for(const file of [doc.path,book.path])fs.copyFileSync(file,path.join(out,path.basename(file)),fs.constants.COPYFILE_EXCL)
  }
})
test('stale source or revoked permission cannot be overridden by a clarification',async t=>{
  const {work,job,files,policy}=await fixture(t)
  fs.appendFileSync(files[0],'changed')
  const answer=()=>work.control(job,{action:'answer_quote',answer:'只列原币',version:1,reviewed:true})
  assert.throws(answer,/已改变/)
  fs.writeFileSync(files[0],inputs[0])
  policy.update({action:'revoke',id:policy.state.roots[0].id,revision:1})
  assert.throws(answer,/未授权/)
  assert.equal(job.version,1)
  assert.equal(job.quoteReview.decision,null)
  work.control(job,{action:'cancel'})
  assert.equal(work.snapshot(job).clarification,null)
})
test('original currencies only, with no FX sheet row',async t=>{
  const {work,job}=await fixture(t)
  work.control(job,{action:'answer_quote',version:1,answer:'只列原币'})
  await running(job)
  const book=quoteOffice({operation:'create_xlsx',data:JSON.stringify({sheets:[{name:'来源'}]})},job.quoteReview)
  assert.doesNotMatch(book.data,/折合人民币/)
  assert.match(book.data,/仅列原币/)
  assert.equal(work.snapshot(job).quoteSummary.converted,null)
})
test('ignore spoofed metadata, derive quote values from two numbered upload snapshots only',()=>{
  const output=path.resolve('output')
  const inputSources=inputs.map((_,i)=>({source:'S'+(i+1),snapshotPath:'inputs/S'+(i+1)+'.md'}))
  const receipts=inputs.map((body,i)=>({tool:'work_read',id:'id'+i,ok:true,version:1,sha256:'fixture',path:path.join(output,inputSources[i].snapshotPath),result:{content:['# 资料','单价99 JPY 数量99 送料100 JPY','以下为原文','','[S1-P1] '+body].join('\n')}}))
  const job={version:1,output,inputSources,receipts,request:instruction}
  const review=collectQuotes(job,receipts[1])
  assert.deepEqual(review.rows.map(r=>[r.ref,r.total]),[['S1','1572'],['S2','34800']])
  receipts[1].result.content+=' 折扣10%'
  assert.equal(collectQuotes(job,receipts[1]),undefined)
})
test('Chinese and Japanese quote labels with correctly grouped thousands',()=>{
  const lines=['数量：100 件\n单价：80 元人民币/件\n运费：300 元人民币','数量：100 個\n単価：1,800 日本円/個\n送料：9,000 日本円']
  const receipts=lines.map((content,i)=>({id:i+1,tool:'work_read',version:1,path:path.resolve(i+'.txt'),ok:true,sha256:'fixture',result:{content}}))
  const collect=()=>collectQuotes({receipts,output:path.resolve('output'),request:instruction,version:1},receipts[1])
  const review=collect()
  assert.equal(review.decision,null)
  assert.deepEqual(review.rows.map(row=>row.total),['8300','189000'])
  assert.match(quoteTable({...review,decision:parseQuoteAnswer(reply)}),/8694/)
  receipts[1].result.content=lines[1].replace('1,800','1,80')
  assert.equal(collect(),undefined)
})
test('confirmed rate produces one reconciled breakdown and rejects the observed false explanation',()=>{
  const review={decision:{mode:'assumed',rate:'0.046'},rows:[
    {currency:'CNY',ref:'A',unit:'80',qty:'100',freight:'300',total:'8300'},
    {currency:'JPY',ref:'B',unit:'1800',qty:'100',freight:'9000',total:'189000'}
  ]}
  const diff=quoteSummary(review).difference
  assert.equal(pairedQuote('生成 comparison.md 和 comparison.docx，两份内容一致'),true)
  assert.equal(pairedQuote('生成 comparison.docx 和单独的 brief.md 摘要'),false)
  const draft=quoteOffice({operation:'create_docx',content:'# 报价\n正文'},review)
  assert.equal(quoteOffice(draft,review).content,draft.content)
  assert.equal(draft.content.match(/## 报价速览/g).length,1)
  assert.deepEqual([diff.goods,diff.freight,diff.total,diff.primary],['280','114','394','货款'])
  const bad='差额 394.00 元，主要来自运费差异（414.00 元 vs 300.00 元）。'
  assert.throws(()=>quoteOffice({operation:'create_docx',content:bad},review),/货款差额 280/)
  assert.throws(()=>quoteOffice({operation:'create_xlsx',data:JSON.stringify({sheets:[{name:'报告',rows:[[bad]]}]})},review),/运费差额 114/)
  assert.throws(()=>validateDifference('货款差额为114元。',review),/差额解释/)
  assert.doesNotThrow(()=>validateDifference(quoteTable(review),review))
  assert.doesNotThrow(()=>validateDifference('差额为394元，主要来自货款。',review))
  const sheet=JSON.parse(quoteOffice({operation:'create_xlsx',data:'{"sheets":[{"name":"对比","rows":[["名称"]]}]}'},review).data).sheets.at(-1)
  assert.deepEqual(sheet.rows.slice(-4).map(row=>row[1]),[280,114,394,'货款'])
  review.decision={mode:'original'}
  assert.equal(quoteSummary(review).difference,null)
  assert.doesNotMatch(quoteTable(review),/差额分解/)
})
test('negative differences, offset, equal totals, equal contributions and fractional cents',()=>{
  const review={decision:{mode:'assumed',rate:'0.05'},rows:[
    {currency:'CNY',total:'100',freight:'10',qty:'2'},
    {currency:'JPY',total:'1980',freight:'100',qty:'2'}
  ]}
  const values=()=>{const d=quoteSummary(review).difference;return [d.goods,d.freight,d.total,d.primary]}
  assert.deepEqual(values(),['4','-5','-1','运费'])
  review.rows[1].total='2000'
  assert.deepEqual(values(),['5','-5','0',null])
  review.rows[1].total='1800'
  assert.deepEqual(values(),['-5','-5','-10',null])
  review.rows[1].total='2000.1'
  review.rows[1].freight='200.09'
  assert.deepEqual(values(),['0.01','0','0.01','货款'])
})
test('only explicit requested deliverables are required and stale stage instructions stay out',()=>{
  assert.deepEqual(quoteTargets('对比两份报价，生成 Word 报告和 Excel 表格'),['.docx','.xlsx'])
  assert.deepEqual(quoteTargets('只读报价.docx，比较报价，不要生成 Excel'),[])
  assert.deepEqual(quoteTargets('比较报价，生成 Word 或 Excel'),[])
  const job={originalInput:'比较两份报价，生成 Word 和 Excel',request:'第一阶段结束就暂停',version:2,receipts:[]}
  assert.doesNotMatch(workRequirements(job),/第一阶段/)
  assert.throws(()=>verifyQuoteDelivery(job,'输出完成'),/docx/)
})

