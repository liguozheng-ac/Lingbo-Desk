import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {sourcePlan, routingRoot, checkSourceRequest, routeTurn} from '../task-routing.mjs'
import {WorkPolicy} from '../work-policy.mjs'
import {WorkService} from '../work-service.mjs'
import {WorkTools} from '../work-tools.mjs'
import {inputManifest} from '../executors/team-artifacts.mjs'
import {reportIssue} from '../report-review.mjs'
test('review Japanese sections without rejecting Chinese sources or surrounding text',()=>{
  const heading='中文正文：税费与运费\n## 日本語要約\n'
  assert.match(reportIssue(heading+'税费は未確認です。'),/日语摘要/)
  assert.match(reportIssue('日本語要約\n評審コストで比較します。'),/日语摘要/)
  assert.equal(reportIssue(heading+'「报价A.txt」の税金は未確認です。\n## 后续\n供应商报价'),'')
  assert.equal(reportIssue('两份报价均未说明税费。'),'')
})

const root={id:'a',path:path.resolve('样本')}
test('no implicit choice from a grant, even with just one directory',()=>{
  const text='核对清单，生成 result.md'
  assert.match(sourcePlan(text,[]).question,/授权/)
  assert.match(sourcePlan(text,[root]).question,/文件夹名/)
  assert.equal(routingRoot('在唯一授权目录里，'+text,[root]),'a')
  assert.equal(routingRoot('在唯一授权目录里，'+text,[root,root]),null)
  assert.equal(routingRoot('不用当前授权目录，'+text,[root]),null)
  assert.throws(()=>checkSourceRequest(sourcePlan(text,[]),text,'x'),/授权/)
})
test('quantities bind the original request and folder, not the model rewrite',()=>{
  for(const text of ['比较两份清单','核对2份报价','compare both schedules','compare two documents','比較 2件の資料']){
    const plan=sourcePlan('在“样本”文件夹里，'+text+'，生成 result.md',[root])
    assert.deepEqual(plan,{rootId:'a',count:2})
    assert.throws(()=>checkSourceRequest(plan,'核对两份报价和两份清单','a'),/数量/)
    assert.throws(()=>checkSourceRequest(plan,'分析四份材料','a'),/数量/)
    assert.throws(()=>checkSourceRequest(plan,text,'other'),/目录/)
    assert.doesNotThrow(()=>checkSourceRequest(plan,'核对两份材料，生成一份文档','a'))
  }
})
test('discussion, uploads, web links and progress are not folder selections',()=>{
  for(const q of ['假如比较两份清单，生成 report.md，可以吗？','比较已上传的两份报价','整理网页资料，生成 notes.md','报告做完了吗？','读取上次任务的产物目录','对比以下内容，生成一份文档','请介绍太阳系']){
    assert.equal(sourcePlan(q,[]),null,q)
  }
})
test('a repeated constraint or a single output does not multiply inputs',()=>{
  const plan=sourcePlan('核对样本里的两份清单，只核对这两份清单，生成一份文档',[root])
  assert.equal(plan.count,2)
  assert.doesNotThrow(()=>checkSourceRequest(plan,'读取两份报价，只处理这两份报价，整理成一份表格','a'))
  assert.throws(()=>checkSourceRequest(plan,'读取两份报价以及两份清单','a'),/数量/)
  assert.match(sourcePlan('核对清单',[]).question,/授权/)
})
function fixture(t){
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'lingbo-scope-'))
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}))
  const folder=path.join(base,'样本'),other=path.join(base,'额外')
  const policy=new WorkPolicy(path.join(base,'policy'))
  for(const directory of [folder,other]){
    fs.mkdirSync(directory)
    policy.update({action:'grant',directory,mode:'write',revision:policy.state.revision})
  }
  for(const n of ['A.txt','B.txt'])fs.writeFileSync(path.join(folder,n),'fixture')
  const tools=new WorkTools({policy})
  const open=()=>new WorkService(path.join(base,'jobs'),{policy,tools,personal:{state:{model:'deepseek'},context:()=>''},skills:{context:()=>({versions:[],text:''})}})
  const work=open()
  work.launch=()=>{} // inspect persisted jobs, never launch a model
  const originalInput='请在样本目录核对两份清单，生成 check.md'
  const plan=sourcePlan(originalInput,policy.state.roots)
  const start=()=>work.create('owner','k',{originalInput,request:'处理目录里的资料'},plan)
  return {folder,other,tools,work,open,start,originalInput}
}
test('selected inputs narrow a larger folder, explicit teams still need an isolated directory',t=>{
  const {folder,work,tools}=fixture(t)
  for (const names of ['“A.txt”','“A.txt”、“A.txt”','“A.txt”、“B.txt”、“C.txt”']) {
    const incomplete=sourcePlan('在样本目录核对两份资料'+names+'，生成 brief.md',work.policy.state.roots)
    assert.match(incomplete.question,/文件名和资料数量不一致/)
  }
  const originalInput='在样本目录核对两份资料“A.txt”、“B.txt”，生成 brief.md'
  const plan=sourcePlan(originalInput,work.policy.state.roots)
  assert.deepEqual(plan.names,['A.txt','B.txt'])
  const extra=path.join(folder,'C.txt')
  fs.writeFileSync(extra,'other')
  assert.throws(()=>inputManifest(folder,['brief.md'],2,plan.names),/无法唯一匹配/)
  const job=work.create('owner','selected',{request:originalInput,originalInput},plan)
  assert.throws(()=>tools.resolve(work.find('owner',job.id),extra),/资料范围/)
})
test('route simple work, distinguish assumptions in a report from hypothetical work',()=>{
  const flags={cloud:true,available:true,directory:true}
  assert.equal(routeTurn('核对一份资料，生成 brief.md',flags).target,'work')
  assert.equal(routeTurn('交叉核对两份清单中的冲突，生成 review.md',flags).target,'team')
  assert.equal(sourcePlan('在样本目录里核对四份资料，生成 review.md，列明汇率假设',[root]).count,4)
  assert.equal(sourcePlan('假设我们核对两份清单，生成 review.md',[root]),null)
})
test('verify paragraph identifiers and compare unit prices independently of freight',()=>{
  assert.equal(reportIssue('[S1-P1]',()=>new Set(['S1-P1'])),'')
  assert.match(reportIssue('[S1-P2]',()=>new Set(['S1-P1'])),/来源编号/)
  const table='1 JPY = 0.05 CNY\n|项目|供应商 A|供应商 B|\n|---|---|---|\n|有效单价|CNY 128 / 件|JPY 2,550 / 件|\n'
  assert.match(reportIssue(table+'供应商 B 虽单价与原币应付高于供应商 A'),/矛盾/)
  assert.equal(reportIssue(table+'B 的单价低于 A，但含运费应付更高'),'')
})
function executionFixture(t){
  const {work,start}=fixture(t)
  const job=work.find('owner',start().id)
  Object.assign(job,{status:'running',controller:new AbortController(),ticket:'fixture',attempts:1})
  const exec=(tool,args)=>work.execute({taskId:job.id,ticket:job.ticket,tool,args})
  const write=content=>exec('work_write',{path:'check.md',content})
  return {job,exec,write,file:path.join(job.output,'check.md')}
}
test('block invalid draft before mutation, accept corrected report and verify final bytes',async t=>{
  const {job,exec,write,file}=executionFixture(t)
  assert.equal((await write('来源 A.txt S1-P1')).paused,false)
  assert.equal(fs.existsSync(file),false)
  assert.equal(job.intent,null)
  assert.equal((await write('来源 A.txt')).ok,true)
  const finish=()=>exec('work_finish',{outcome:'complete',summary:'已生成'})
  fs.writeFileSync(file,'changed')
  assert.match((await finish()).error,/写入回执/)
  fs.writeFileSync(file,'来源 A.txt')
  assert.equal((await finish()).ok,true)
})
test('a second invalid draft stops the attempt, without replay or user-file changes',async t=>{
  const {job,write,file}=executionFixture(t)
  await write('来源 S1-P2')
  assert.equal((await write('来源 S1-P3')).paused,true)
  assert.equal(job.finish.outcome,'needs_input')
  assert.equal(job.stopAs,'paused')
  assert.equal(fs.existsSync(file),false)
})
test('extra files block both work and team inputs before any job is launched',t=>{
  const {folder,work,start}=fixture(t)
  assert.equal(inputManifest(folder,['check.md'],2).length,2)
  for(const n of ['C.txt','D.txt'])fs.writeFileSync(path.join(folder,n),'unrelated')
  assert.throws(start,/无法唯一匹配/)
  assert.equal(work.jobs.size,0)
  assert.throws(()=>inputManifest(folder,['check.md'],2),/无法唯一匹配/)
})
test('scoped work survives restart, ignores new files and cannot read another grant',async t=>{
  const {folder,other,tools,open,start,originalInput}=fixture(t)
  const created=start()
  assert.equal(created.rootIds.length,1)
  const job=open().find('owner',created.id)
  assert.equal(job.request,originalInput)
  job.controller=new AbortController()
  const later=path.join(folder,'C.txt')
  fs.writeFileSync(later,'unrelated')
  const result=await tools.execute(job,'work_list',{path:folder})
  assert.deepEqual(result.value.entries.map(e=>e.name).sort(),['A.txt','B.txt'])
  assert.throws(()=>tools.resolve(job,later),/资料范围/)
  assert.throws(()=>tools.resolve(job,later,true),/资料范围/)
  assert.throws(()=>tools.resolve(job,other),/未授权/)
  assert.equal(tools.resolve(job,path.join(folder,'A.txt')),path.join(folder,'A.txt'))
  assert.equal(tools.resolve(job,'check.md',true),path.join(job.output,'check.md'))
})

test('enforce an exact Japanese section length without applying it to unrelated files',async t=>{
  const {job,write,file}=executionFixture(t)
  job.request='最后单独一节“日本語要約”，用两句日文概括推荐理由和差额。'
  const valid='## 日本語要約\n納期は9日間です。税金は未確認です。'
  assert.match((await write(valid+'仕入先Bを推奨します。')).error,/恰好 2 句/)
  assert.equal(fs.existsSync(file),false)
  assert.equal((await write(valid)).ok,true)
})
