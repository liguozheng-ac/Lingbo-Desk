import fs from 'node:fs';
import {Server} from '@modelcontextprotocol/sdk/server/index.js';
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js';
import {ListToolsRequestSchema,CallToolRequestSchema} from '@modelcontextprotocol/sdk/types.js';
import {callRuntime} from './runtime-team.mjs';
const {tools}=JSON.parse(fs.readFileSync(new URL('./team-tools.json',import.meta.url),'utf8'));
const allow=new Set(tools.map(t=>t.name));
const server=new Server({name:'lingbo-scoped-team-bridge',version:'0.2.0'},{capabilities:{tools:{}}});
server.setRequestHandler(ListToolsRequestSchema,async()=>({tools}));
server.setRequestHandler(CallToolRequestSchema,async({params})=>{
  if(!allow.has(params.name))return {isError:true,content:[{type:'text',text:'Tool is outside the configured team scope'}]};
  try{const result=await callRuntime('call',{tool:params.name,arguments:params.arguments||{}});return {content:[{type:'text',text:JSON.stringify(result)}]};}
  catch{return {isError:true,content:[{type:'text',text:'Scoped team operation failed; no automatic retry was performed'}]};}
});
await server.connect(new StdioServerTransport());
