// Deterministic HTTP fixture, not a model or a real multi-Agent execution.
import http from 'node:http';import fs from 'node:fs';import path from 'node:path';
export async function startTeamCoreFixture({readQuotes=false}={}){
 const calls=[],teams=new Map();let serial=0;
 const json=(res,data,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify({success:status===200,data}));};
 const server=http.createServer(async(req,res)=>{
  let raw='';for await(const b of req)raw+=b;const body=raw?JSON.parse(raw):{};calls.push({method:req.method,route:req.url,body});
  if(req.url==='/login'){res.writeHead(200,{'Content-Type':'application/json','Set-Cookie':'aionui-csrf-token=synthetic-csrf-fixture; Path=/'});res.end(JSON.stringify({success:true,token:'synthetic-core-fixture-session'}));return;}
  if(req.headers.authorization!=='Bearer synthetic-core-fixture-session')return json(res,{},401);
  if(req.method!=='GET'&&req.headers['x-csrf-token']!=='synthetic-csrf-fixture')return json(res,{},403);
  if(req.url==='/api/assistants')return json(res,[{id:'leader',enabled:true,team_selectable:true},{id:'worker',enabled:true,team_selectable:true}]);
  if(req.url==='/api/teams'&&req.method==='POST'){
   const id='core-'+(++serial),members=body.agents.map((a,i)=>({name:a.name,role:a.role,assistant_id:a.assistant_id,slot_id:id+'-slot-'+i,conversation_id:id+'-conversation-'+i}));teams.set(id,{id,members,cwd:body.workspace,active:false,done:false,messages:{},pending:[]});return json(res,{id,assistants:members});
  }
  let m=/^\/api\/teams\/([^/]+)(.*)$/.exec(req.url);
  if(m){const t=teams.get(m[1]),suffix=m[2];if(!t)return json(res,{},404);
   if(suffix==='/run-state')return json(res,{active_run:t.active?{team_run_id:t.id+'-run'}:null,slot_work:[]});
   if(suffix==='/tasks')return json(res,[{subject:'Controlled fixture task',status:t.done?'completed':'in_progress'}]);
   if(suffix==='/messages'){
    t.active=true;const name=/Expected NEW files: ([^.]+\.[a-z]+)\./.exec(body.content)?.[1]||'report.md',target=path.join(t.cwd,name);t.target=target;t.content=readQuotes?'# SYNTHETIC FIXTURE REPORT\n\n|项目|A|B|\n|---|---|---|\n|运费|30 CNY|500 JPY|\n\n来源：quote.txt、quote-b.txt':'SYNTHETIC FIXTURE REPORT\nSource: quote.txt\n';
    t.pending=[{id:t.id+'-write',call_id:t.id+'-write',options:[{value:'allow-once'},{value:'reject-once'}]}];t.messages[t.members[1].conversation_id]=[{content:{update:{tool_call_id:t.id+'-write',title:'write',status:'in_progress',raw_input:{file_path:target,content:t.content,sandbox_permissions:'workspace-write',justification:'Create one declared synthetic report'}}}}];
    if(readQuotes){
      for(const file of ['quote.txt','quote-b.txt']){
        const source=path.join(t.cwd,file);
        fs.readFileSync(source,'utf8');
        t.messages[t.members[1].conversation_id].push({content:{update:{tool_call_id:t.id+'-source-'+file,title:'read',status:'completed',raw_input:{file_path:source}}}});
      }
    }
    return json(res,{run:{team_run_id:t.id+'-run'}});
   }
   if(suffix==='/session'&&req.method==='DELETE'){t.active=false;return json(res,{});}
   if(suffix.endsWith('/cancel')){t.active=false;t.pending=[];return json(res,{});}
   return json(res,{});
  }
  m=/^\/api\/conversations\/([^/]+)\/(.*)$/.exec(req.url);
  if(m){const t=[...teams.values()].find(t=>t.members.some(a=>a.conversation_id===m[1]));if(!t)return json(res,{},404);
   if(m[2]==='messages')return json(res,{items:t.messages[m[1]]||[]});
   if(m[2]==='confirmations')return json(res,m[1]===t.members[1].conversation_id?t.pending:[]);
   if(m[2].endsWith('/confirm')){const allowed=body.data==='allow-once';t.pending=[];if(allowed){fs.writeFileSync(t.target,t.content);t.messages[m[1]][0].content.update.status='completed';t.messages[m[1]].push({content:{update:{tool_call_id:t.id+'-read',title:'read',status:'completed',raw_input:{file_path:t.target}}}});}else t.messages[m[1]][0].content.update.status='failed';t.active=false;t.done=allowed;return json(res,{});}
  }
  return json(res,{},404);
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 return {origin:'http://127.0.0.1:'+server.address().port,calls,teams,close:async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));}};
}
