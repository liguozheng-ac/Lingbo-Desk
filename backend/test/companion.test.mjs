import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {StageRelay,taskRow,timeline,appearance,manner,setAppearance} from '../companion.mjs';
import {PersonalStore} from '../personal-store.mjs';
import {personalInput} from '../../desktop/bridges/commands.mjs';

test('rows distinguish approval, clarification, interruption and unverified text',()=>{
  const job={id:'w1',status:'running',request:'Compare',approval:{private:'hide'}};
  const item=taskRow('work',job,'actor:1');
  assert.equal(item.group,'review');
  assert.equal(new URL(item.link,'http://localhost').searchParams.get('session'),'actor:1');
  assert.ok(!JSON.stringify(item).includes('hide'));
  assert.equal(taskRow('work',{status:'paused',clarification:true},'me').status,'待补充');
  assert.equal(taskRow('agent',{status:'running'},'me').status,'执行中');
  assert.equal(taskRow('agent',{status:'finished',state:'已返回文本，待复核'},'me').status,'已返回文本，待复核');
  assert.equal(taskRow('team',{status:'interrupted'},'me').group,'attention');
  assert.equal(taskRow('team',{status:'running',approvals:[{}]},'me').group,'review');
  assert.equal(taskRow('agent',{status:'cancelled'},'me').group,'cancelled');
});

test('hub is scoped, sorted and uses report snapshots for artifacts',()=>{
  const report={id:'p',sessionId:'a',status:'completed',createdAt:'2026-01-01'};
  const tasks={jobs:new Map([['p',report],['secret',{sessionId:'other'}]]),
    snapshot(id){assert.equal(id,'p');return {...report,artifacts:['report.docx']}}};
  const work={list:owner=>owner==='b'?[{id:'w',createdAt:'2026-01-02'}]:[]};
  const agents={snapshot:(_,brief)=>{assert.ok(brief);return {jobs:[]}}};
  const rows=timeline({work,tasks,teams:{},agents},['a','a','b',null]);
  assert.deepEqual(rows.map(j=>j.id),['w','p']);
  assert.deepEqual(rows[1].files,['report.docx']);
});

test('stage handoff requires a live desktop and never replays a command',async()=>{
  const relay=new StageRelay(1000);
  assert.throws(()=>relay.request('list'),/未连接/);
  relay.pulse({model:'M',mic:true,other:'redact'});
  assert.equal(relay.current.other,undefined);
  assert.throws(()=>relay.request('unknown'),/无效/);
  const result=relay.request('apply',{id:'M'});
  assert.throws(()=>relay.request('remove'),/正在处理/);
  const command=relay.pulse({});
  assert.equal(command.action,'apply');
  assert.equal(relay.pulse({}),null);
  relay.pending.finish({result:{id:'M'}});
  assert.deepEqual(await result,{id:'M'});
  assert.equal(relay.pulse({}),null);
});

test('pending stage uploads expire without delivery after timeout',async()=>{
  const relay=new StageRelay(15);
  relay.pulse({});
  await assert.rejects(relay.request('inspect',{},Buffer.alloc(1)),/超时/);
  assert.equal(relay.pending,null);
  assert.equal(relay.pulse({}),null);
});

test('mode persists without changing model, stale settings cannot overwrite data',t=>{
  const dir=mkdtempSync(join(tmpdir(),'lingbo-mode-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const personal=new PersonalStore(dir);
  const choice={mode:'companion',tone:'gentle',revision:0};
  assert.equal(appearance(personal).mode,'work');
  setAppearance(personal,choice);
  assert.match(manner(new PersonalStore(dir)),/陪伴.*温和/);
  assert.equal(personal.state.model,'deepseek');
  assert.throws(()=>setAppearance(personal,choice),/刷新/);
  assert.throws(()=>setAppearance(personal,{...choice,tone:'invalid',revision:1}),/有效/);
});

test('undo only matches a dedicated personal instruction',()=>{
  assert.equal(personalInput('请撤销刚才保存的记忆。'),'请撤销刚才保存的记忆。');
  assert.equal(personalInput('请撤销刚才保存的记忆是什么意思'),null);
  assert.equal(personalInput('撤销文件写入'),null);
});
