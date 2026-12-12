import test from 'node:test';
import assert from 'node:assert/strict';
import {entries,stages} from '../team-monitor.mjs';
import {observeTool,teamAlert} from '../executors/team-telemetry.mjs';
import {teamLocation} from '../../desktop/launcher/workspace-window.mjs';

test('tool trace projects whitelisted fields, scopes IDs to a member and preserves timestamps',()=>{
  const j={cwd:process.cwd(),inputs:[{name:'quote.txt'}],outputs:['out.md']};
  const input={file_path:'quote.txt',content:'PRIVATE'};
  const tool={title:'read',status:'in_progress',input};
  const member={role:'lead',conversation_id:'PRIVATE'};
  const emit=(call,at)=>observeTool(j,member,'PRIVATE',call,at);
  emit(tool,1);emit(tool,10);
  assert.equal(j.trace.length,1);assert.equal(j.trace[0].at,1);
  emit({...tool,status:'completed'},2000);
  assert.equal(j.trace[0].firstSeen,1);assert.equal(j.trace[0].target,'资料 1');
  observeTool(j,{role:'teammate',conversation_id:'worker'},'PRIVATE',{...tool,title:'mcp__aionui-team__team_send_message'},3000);
  observeTool(j,member,'other',{title:'PRIVATE',input,status:'PRIVATE'},4000);
  assert.equal(j.trace.length,3);
  assert.equal(JSON.stringify([j.trace,entries(j,true)]).includes('PRIVATE'),false);
  assert.equal(entries(j,true)[1].label,'执行员');
});
test('a queued or uncertain submission never yields an acceptance or a delivery toast',()=>{
  const job={status:'queued'};
  assert.equal(teamAlert(job),undefined);
  Object.assign(job,{status:'running',sendState:'unknown',transitions:[{status:'starting'},{status:'running'}]});
  assert.equal(teamAlert(job),undefined);
  assert.notEqual(stages(job)[1][1],'done');
  Object.assign(job,{sendState:'acknowledged',runId:'ok'});
  assert.equal(teamAlert(job),'accepted');
  job.transitions.push({status:'awaiting_approval'},{status:'running'});
  assert.equal(teamAlert(job),undefined);
  Object.assign(job,{status:'finished',verification:{verified:true},runtimeStopped:true});
  assert.equal(teamAlert(job),undefined);
  assert.equal(stages(job).at(-1)[0],'未交付');
  job.status='completed';
  assert.equal(teamAlert(job),'delivered');
  assert.equal(stages(job)[3][1],'');
});
test('notification links stay within a single specific task and owner',()=>{
  const msg={id:'team-'+crypto.randomUUID(),sessionId:'role:one'};
  const url=new URL(teamLocation('http://127.0.0.1:3850',msg));
  assert.equal(url.pathname,'/teams');
  assert.equal(url.searchParams.get('session'),msg.sessionId);
  assert.equal(url.searchParams.get('task'),msg.id);
  assert.throws(()=>teamLocation('',{...msg,sessionId:'evil&session=other'}));
  assert.throws(()=>teamLocation('',{...msg,id:'../workspace'}));
});
