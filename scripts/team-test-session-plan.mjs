import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';

const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const terminal=new Set(['completed','finished','failed','cancelled']);
const inside=(root,target)=>{const rel=path.relative(root,target);return !path.isAbsolute(rel)&&rel!==''&&rel!=='..'&&!rel.startsWith('..'+path.sep);};

// Read-only planning: titles, previews and message bodies are never used as
// ownership evidence. The caller must still freshly inspect the app thread.
export function planTestSessions({artifactsDirectory,runDirectory,jobs,bindings}){
  const artifacts=fs.realpathSync(artifactsDirectory),run=fs.realpathSync(runDirectory);
  if(!inside(artifacts,run))throw Error('Select a specific test run under artifacts');
  const candidates=[],skipped=[],seen=new Set();
  for(const job of jobs){
    const skip=reason=>skipped.push({taskId:job.id,reason});
    if(typeof job.id!=='string'||!job.id.startsWith('team-')||!uuid.test(job.id.slice(5))||job.kind!=='team'||job.schema!==1){skip('invalid_task');continue;}
    let cwd;try{cwd=fs.realpathSync(job.cwd);}catch{skip('missing_workspace');continue;}
    if(!inside(run,cwd)){skip('outside_test_run');continue;}
    if(!terminal.has(job.status)||job.runtimeStopped!==true||job.uncertain||job.approvals?.length){skip('unsettled_task');continue;}
    const leads=job.members?.filter(m=>m.role==='lead');
    if(leads?.length!==1){skip('ambiguous_leader');continue;}
    const matches=bindings.filter(b=>b.conversationId===leads[0].conversation_id);
    if(matches.length!==1||!uuid.test(matches[0].threadId||'')||matches[0].status!=='idle'){skip('unsettled_or_missing_binding');continue;}
    const threadId=matches[0].threadId;
    if(seen.has(threadId)){skip('shared_thread_requires_review');continue;}
    seen.add(threadId);
    candidates.push({taskId:job.id,conversationId:leads[0].conversation_id,threadId,cwd,hostId:'local'});
  }
  // A session shared by tasks must not be archived using just one finished task.
  const duplicates=new Set(skipped.filter(s=>s.reason==='shared_thread_requires_review').map(s=>{
    const job=jobs.find(j=>j.id===s.taskId),lead=job.members.find(m=>m.role==='lead');
    return bindings.find(b=>b.conversationId===lead.conversation_id)?.threadId;
  }));
  return {schema:1,operation:'archive_only',candidates:candidates.filter(c=>!duplicates.has(c.threadId)),skipped};
}

export function reviewArchiveCandidate(candidate,thread){
  if(!thread||thread.id!==candidate.threadId||thread.kind!=='codex'||thread.hostId!==candidate.hostId)return false;
  const status=typeof thread.status==='string'?thread.status:thread.status?.type;
  if(!['idle','notLoaded'].includes(status)||thread.activeFlags?.length)return false;
  try{return fs.realpathSync(thread.cwd)===fs.realpathSync(candidate.cwd);}catch{return false;}
}

async function main(){
  const {values}=parseArgs({options:{workspace:{type:'string'},run:{type:'string'},task:{type:'string',multiple:true}}});
  if(!values.workspace||!values.run||!values.task?.length||values.task.some(id=>!id.startsWith('team-')||!uuid.test(id.slice(5))))throw Error('Use --workspace <data directory> --run <artifacts run> --task <exact team UUID>');
  const local=path.join(path.resolve(values.workspace),'.local');
  const jobs=values.task.map(id=>JSON.parse(fs.readFileSync(path.join(local,'team-tasks',id+'.json'),'utf8')));
  const {DatabaseSync}=await import('node:sqlite');
  const db=new DatabaseSync(path.join(local,'managed-core/aionui-backend.db'),{readOnly:true});
  let bindings;
  try{const query=db.prepare('SELECT conversation_id AS conversationId, session_id AS threadId, session_status AS status FROM acp_session WHERE conversation_id = ?');bindings=jobs.flatMap(j=>j.members.filter(m=>m.role==='lead').flatMap(m=>query.all(m.conversation_id)));}finally{db.close();}
  const artifactsDirectory=fileURLToPath(new URL('../artifacts',import.meta.url));
  process.stdout.write(JSON.stringify(planTestSessions({artifactsDirectory,runDirectory:path.resolve(values.run),jobs,bindings}),null,2)+'\n');
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))main().catch(()=>{console.error('Cannot verify test session ownership; no archive performed');process.exitCode=1;});
