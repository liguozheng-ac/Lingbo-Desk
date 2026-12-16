import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { clarifyFileIntent } from '../task-routing.mjs';
import { parseQuoteFacts, validateDifference } from '../quote-review.mjs';
import { approvalContext } from '../executors/core-approvals.mjs';
import { inputManifest, verifyTeamArtifacts } from '../executors/team-artifacts.mjs';

const sources=['单价128 CNY；数量12；运费36 CNY；交期7天；税费未说明。','単価2850 JPY；数量12；送料600 JPY；納期4日；税金は不明。'];
const bad='- 运费币种：原文对运费的币种**未逐项单独标注**。本文件中的小计按各报价上下文币种计算。';
const good='运费币种已明确，税费未注明。A 运费 36 CNY，B 送料 600 JPY。';
test('uncertain file negation or contradictory operations require a fresh request',()=>{
  for(const request of ['只新建采购对比点md叠改原件，现在执行','只新建报告，覆盖原文件','别改原件，同时删除原件','碟 修 改 原 始 文 档'])
    assert.match(clarifyFileIntent(request),/本轮未执行/);
  for(const request of ['只新建报告，别改原件','只新建报告，原件不动','只新建采购对比.md，不要修改原始文件','叠加运费','请修改原件','叠改后继续讨论'])
    assert.equal(clarifyFileIntent(request),'');
});
test('Office review rejects unsupported missing-freight-currency claims for explicitly marked sources only',()=>{
  const rows=sources.map(parseQuoteFacts);
  const review={rows,decision:{mode:'original'}};
  for(const text of [bad,'运费币种未说明','送料の通貨は不明','Freight currency not specified',[[bad]]])
    assert.throws(()=>validateDifference(text,review),/36 CNY、600 JPY/);
  for(const text of [good,'运费币种并非未标注','运费币种明确。税费未说明','未给出汇率，不对运费币种进行换算。'])
    assert.doesNotThrow(()=>validateDifference(text,review));
  assert.equal(parseQuoteFacts(sources[1].replace('600 JPY','600')),undefined);
  assert.doesNotThrow(()=>validateDifference(bad,{rows:rows.slice(0,1)}));
});
test('team proposal and actual readback both compare original input hashes and facts',t=>{
  const cwd=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'lingbo-quote-')));
  t.after(()=>fs.rmSync(cwd,{recursive:true,force:true}));
  sources.forEach((s,i)=>fs.writeFileSync(path.join(cwd,i+'.txt'),s));
  const name='result.md',file=path.join(cwd,name);
  const job={cwd,outputs:[name],inputs:inputManifest(cwd,[name]),fileEvidence:['read','write'].map(operation=>({operation,path:file}))};
  const check=content=>approvalContext({call_id:'1',options:[{value:'allow_once'},{value:'reject_once'}]},
    {title:'write',status:'pending',input:{file_path:name,content,sandbox_permissions:'workspace-write'}},job,x=>x);
  assert.equal(check(good).supported,true);
  assert.equal(check(bad).supported,false);
  assert.equal(check(bad).allow,undefined);
  assert.match(check(bad).reason,/币种与原文冲突/);
  assert.equal(fs.existsSync(file),false);
  fs.writeFileSync(file,bad);
  assert.equal(verifyTeamArtifacts(job).verified,false);
  assert.match(verifyTeamArtifacts(job).limitation,/币种与原文冲突/);
  fs.writeFileSync(file,good);
  assert.equal(verifyTeamArtifacts(job).verified,true);
  fs.writeFileSync(path.join(cwd,'0.txt'),sources[0].replace('36','37'));
  assert.equal(verifyTeamArtifacts(job).verified,false);
});
