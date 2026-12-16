import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {resolveCodexPath} from '../executors/codex-path.mjs'
import {summaryCount,summaryPrompt,summaryIssue} from '../executors/team-summary.mjs'
import {approvalContext} from '../executors/core-approvals.mjs'
import {verifyTeamArtifacts} from '../executors/team-artifacts.mjs'

const old='C:\\Program Files\\WindowsApps\\OpenAI.Codex_26.1209.5187.0_x64__2p2nqsd0c76g0\\app\\resources\\codex.exe'
const current=old.replace('1209.5187','1212.2500')
test('Store upgrades resolve only the registered family when the pinned path disappears',async()=>{
  assert.equal(await resolveCodexPath(old,()=>current,f=>f===current),current)
  for(const invalid of [current.replace('2p2nqsd0c76g0','unknown'),current.replace('codex.exe','other.exe'),'codex.exe',old])
    await assert.rejects(resolveCodexPath(old,()=>invalid,f=>f!==old),/已失效/)
  await assert.rejects(resolveCodexPath(old,()=>{throw Error('invalid signer')},()=>false),/已失效/)
  for(const configured of [current,'C:\\Tools\\custom.exe']){
    let invoked=false
    assert.equal(await resolveCodexPath(configured,()=>{invoked=true},f=>f===current),configured)
    assert.equal(invoked,false)
  }
})

const request='仅生成 comparison.md，结尾加两句日语摘要。'
const name='comparison.md',inputs=[{name:'报价A.txt'}]
const job={request,outputs:[name],inputs}
const heading='## 日本語要約\n'
const ok=heading+'見積書A（报价A.txt）の送料は36元です。見積書Bの納期は4日です。'
test('summary contract follows the exact count without imposing it on ordinary documents',()=>{
  for(const s of [request,'附２句日文摘要','日语摘要写成两句','日本語の要約を2文','a two-sentence Japanese summary'])assert.equal(summaryCount(s),2,s)
  for(const s of ['附日文摘要','两份报价','例如两句日语摘要','至少两句日语摘要','不需要两句日语摘要','不超过两句日语摘要','十二句日语摘要'])assert.equal(summaryCount(s),0,s)
  assert.match(summaryPrompt({...job,request:'中文报告',summarySentences:2}),/EXACTLY 2/)
  assert.equal(summaryIssue(job,name,ok),'')
  assert.equal(summaryIssue({...job,outputs:[name,'notes.md']},name,'report'),'')
  assert.equal(summaryIssue(job,name,ok+'\n## 来源\n报价A.txt'),'')
  assert.match(summaryIssue(job,name,'摘要'),/标明/)
  assert.match(summaryIssue(job,name,ok+'税金は未定です。'),/恰好 2/)
  assert.match(summaryIssue(job,name,ok.replace('見積書A','文件 A')),/中文/)
  assert.match(summaryIssue(job,name,heading+'两份报价。还未确认。'),/句式/)
})

test('summary rechecked at approval and delivery, including a changed draft with valid read and write receipts',t=>{
  const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'lingbo-summary-'))
  t.after(()=>fs.rmSync(cwd,{recursive:true,force:true}))
  const target=path.join(cwd,name),task={...job,cwd,inputs:[],fileEvidence:['write','read'].map(operation=>({path:target,operation}))}
  const content=heading+'両社の通貨は異なります。税金は未定です。'
  const approval=body=>approvalContext({call_id:'write',options:[{value:'allow-once'},{value:'reject-once'}]},
    {title:'write',status:'pending',input:{file_path:target,content:body,sandbox_permissions:'workspace-write'}},task,x=>x)
  assert(approval(content).supported)
  assert.equal(approval(content+'追加です。').supported,false)
  assert.equal(approval(content.replace('両社','文件')).supported,false)
  fs.writeFileSync(target,content)
  assert(verifyTeamArtifacts(task).verified)
  fs.appendFileSync(target,'追加です。')
  assert.equal(verifyTeamArtifacts(task).verified,false)
  assert.match(verifyTeamArtifacts(task).conflict,/恰好 2/)
})
