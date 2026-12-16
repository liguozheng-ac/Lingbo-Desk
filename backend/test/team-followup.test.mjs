import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inputManifest } from '../executors/team-artifacts.mjs';
import { spokenProgress, teamFollowup } from '../executors/team-followup.mjs';
import { quoteFields } from '../quote-review.mjs';

function demo(t) {
  const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'lingbo-followup-'));
  t.after(()=>fs.rmSync(cwd,{recursive:true,force:true}));
  const dir=fileURLToPath(new URL('../../docs/demo-inputs/',import.meta.url));
  for(const name of ['供应商甲-中文.md','供应商乙-日本語.md'])
    fs.copyFileSync(path.join(dir,name),path.join(cwd,name));
  const job={cwd,sessionId:'owner',id:'team-A',request:'对比报价',outputs:['review.md'],status:'running',
    inputs:inputManifest(cwd,[]),readInputs:[0,1],updatedAt:new Date().toISOString()};
  const jobs=[job];
  const service={followupIndex:owner=>jobs.filter(j=>j.sessionId===owner),find:(owner,id)=>jobs.find(j=>j.sessionId===owner&&j.id===id),workspace:()=>cwd};
  const feature={service,connected:true};
  const ask=(text,owner='owner',busy=false)=>teamFollowup(feature,owner,text,()=>busy);
  return {job,jobs,service,feature,ask};
}

test('demo documents: partial facts, identical currencies and distinct languages',t=>{
  const {ask}=demo(t);
  const response=ask('日本語の見積書の送料と納期を教えてください。');
  assert.match(response,/送料 要確認.*納期 2026-12-15/);
  assert.doesNotMatch(response,/800|2026-12-10/);
  assert.match(ask('中文报价运费是多少？'),/800 CNY/);
  const both=ask('What are the shipping costs and quantities for both quotes?');
  assert.match(both,/Chinese quote, shipping 800 CNY/);
  assert.match(both,/Japanese quote, shipping unconfirmed/);
  assert.match(both,/quantity 120/);
  assert.doesNotMatch(both,/PRIVATE|联系人|見積日|\.md/);
  assert.match(ask('两份报价合计多少？'),/待确认/);
});

test('missing receipts, revoked grant, changed input or detached runtime block facts',t=>{
  const {job,ask,service,feature}=demo(t);
  job.readInputs=[0];
  assert.match(ask('运费多少？'),/回执/);
  job.readInputs=[0,1];
  feature.connected=false;
  assert.match(ask('How far along are we?'),/disconnected/);
  feature.connected=true;
  service.workspace=()=>{throw Error('private path');};
  assert.match(ask('运费多少？'),/无法/);
  service.workspace=()=>job.cwd;
  fs.appendFileSync(path.join(job.cwd,job.inputs[0].name),'private change');
  assert.match(ask('送料はいくらですか？'),/確認できません/);
});

test('ordinary chat, other sessions and ambiguous work never inherit a quote',t=>{
  const {ask,jobs,job}=demo(t);
  assert.equal(ask('Tell me the shipping cost?','other'),'');
  for(const text of ['How are you doing?','什么是增值税？','翻译这句话：运费是多少？','取消团队任务','Tell me a story.'])
    assert.equal(ask(text),'',text);
  assert.match(ask('运费是多少？','owner',true),/文件名/);
  jobs.push({...job,id:'team-B',outputs:['another.md']});
  assert.match(ask('What is the status?'),/Which team task/);
  assert.match(ask('review.md 的运费是多少？'),/800 CNY/);
  assert.doesNotMatch(ask('wrong.md 的运费是多少？'),/800 CNY/);
  assert.doesNotMatch(ask('draft-review.md 的运费是多少？'),/800 CNY/);
  for (const item of jobs) {item.status='completed';item.updatedAt='2001-01-01T00:00:00Z';}
  assert.equal(ask('运费多少？'),'');
});

test('progress relies on receipts and final verification rather than teammate statements',()=>{
  const job={status:'running',inputs:[{},{}],readInputs:[1,1],result:'All done'};
  assert.match(spokenProgress(job,2),/1 of 2.*No file write/);
  job.fileEvidence=[{operation:'write'}];
  assert.match(spokenProgress(job,1),/書き込み.*まだ/);
  job.status='completed';
  assert.match(spokenProgress(job,2),/unverified/);
  job.verification={verified:true};
  assert.match(spokenProgress(job,2),/passed verification/);
  job.status='finished';
  assert.match(spokenProgress(job),/未全部核验/);
});

test('unclear fields do not manufacture totals, fees or tax certainty',()=>{
  const source='单价 10 CNY 数量 2 件 运费 50 CNY 运费 30 CNY 未含税 含税';
  const facts=quoteFields(source);
  assert.equal(facts.freight,null);
  assert.equal(facts.tax,null);
  assert.equal(facts.total,undefined);
  assert.equal(quoteFields('单价 10 CNY 数量 2 件 运费 25 JPY').total,undefined);
});
