const routes={lingbo_submit_work:'/work/submit',lingbo_work_control:'/work/control',lingbo_team_context:'/teams/chat-context',lingbo_submit_team_task:'/teams/chat-submit',lingbo_team_control:'/teams/chat-control'};
export function bridgeToolRoute(name){if(!Object.hasOwn(routes,name))throw Error('未注册的本机工具');return routes[name];}
export function noticeTurn(sessions,context){return !!sessions.getSessionMessages(context.sessionId).find(m=>m.role==='user'&&m.id===context.turnId)?.notice;}
export function toolTurnAllowed(turn,team=false){return !!turn&&!turn.noticeOnly&&(!team||typeof turn.turnId==='string'&&!!turn.turnId);}
export function settleToolTurn(inputs,context){if(inputs.get(context.sessionId)?.turnId===context.turnId)inputs.delete(context.sessionId);}
