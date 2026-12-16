// Synthetic protocol peer: no model, credentials, files, shell, or external API.
import readline from 'node:readline';
const mode=process.argv[2]||'normal',rl=readline.createInterface({input:process.stdin});
const send=value=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...value})+'\n');
const reply=(id,result)=>send({id,result});let inflight;
const update=u=>send({method:'session/update',params:{sessionId:'synthetic-session',update:u}});
for await (const line of rl){
  let m;try{m=JSON.parse(line);}catch{continue;}
  if(m.method==='initialize'){
    if(mode==='bad-stdout'){process.stdout.write('private non protocol output\n');continue;}
    if(mode==='hang-init')continue;
    reply(m.id,{protocolVersion:1,agentInfo:{name:'synthetic-fixture',version:'1'},agentCapabilities:{sessionCapabilities:{resume:{},close:{}}}});
  }else if(m.method==='session/new')reply(m.id,{sessionId:'synthetic-session',...(mode==='models'?{
    configOptions:[{type:'select',id:'engine',category:'model',name:'Model',currentValue:'standard',
      options:[{value:'standard',name:'Standard'},{value:'small',name:'Small'}]}]
  }:{})});
  else if(m.method==='session/set_config_option' && m.params.configId==='engine' && m.params.value==='small')reply(m.id,{configOptions:[]});
  else if(m.method==='session/resume')send({id:m.id,error:{code:-32002,message:'Synthetic missing session'}});
  else if(m.method==='session/close'){
    if(mode==='hang-exit')continue;
    reply(m.id,{});
  }else if(m.method==='session/prompt'){
    if(mode==='exit-mid'){process.exit(7);}
    if(mode==='cancel'){inflight=m.id;update({sessionUpdate:'tool_call',toolCallId:'tool',title:'read',rawInput:{file_path:'synthetic.txt'},status:'in_progress'});continue;}
    if(mode==='permission'){
      inflight=m.id;update({sessionUpdate:'tool_call',toolCallId:'tool',title:'write',rawInput:{file_path:'synthetic.txt',content:'synthetic'},status:'in_progress'});
      send({id:'approval',method:'session/request_permission',params:{sessionId:'synthetic-session',toolCall:{toolCallId:'tool'},options:[{optionId:'yes',kind:'allow_once',name:'Allow once'},{optionId:'no',kind:'reject_once',name:'Reject once'}]}});continue;
    }
    process.stderr.write('synthetic private stderr body\n');
    update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:'SYNTHETIC_ACP_OK'}});reply(m.id,{stopReason:'end_turn'});
  }else if(m.method==='session/cancel'){
    if(inflight!==undefined){reply(inflight,{stopReason:'cancelled'});inflight=undefined;}
  }else if(m.id==='approval'){
    update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:m.result?.outcome?.optionId==='no'?'REJECTED':'CANCELLED'}});reply(inflight,{stopReason:'end_turn'});inflight=undefined;
  }else if(m.method&&m.id!==undefined)send({id:m.id,error:{code:-32601,message:'Unsupported synthetic method'}});
}
if(mode==='hang-exit')setInterval(()=>{},1000);
