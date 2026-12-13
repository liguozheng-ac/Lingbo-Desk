const $ = id => document.getElementById(id);
const el = (tag, text, cls) => {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (cls) element.className = cls;
  return element;
};
const icons = {
  cpu:'M5 5H19V19H5ZM9 9H15V15H9ZM9 2V5M15 2V5M9 19V22M15 19V22M2 9H5M2 15H5M19 9H22M19 15H22',
  pulse:'M2 12H7L10 4L14 20L17 12H22',
  clock:'M22 12A10 10 0 1 1 2 12A10 10 0 1 1 22 12M12 6V12L16 14',
  file:'M6 2H14L19 7V22H5V2ZM14 2V8H19M9 14L11 16L15 12',
  voice:'M4 10V14M8 5V19M12 8V16M16 3V21M20 10V14',
  lead:'M3 4H21V20H3ZM7 9L10 12L7 15M13 15H17',
  worker:'M12 2L22 7L12 12L2 7ZM2 12L12 17L22 12M2 17L12 22L22 17',
};
function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg'), path = document.createElementNS(ns, 'path');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('aria-hidden','true');
  for (const [k,v] of Object.entries({d:icons[name],fill:'none',stroke:'currentColor','stroke-width':1.8,'stroke-linecap':'round','stroke-linejoin':'round'})) path.setAttribute(k,v);
  svg.append(path);
  return svg;
}
const active = new Set(['queued','starting','running','awaiting_approval','cancel_requested']);
const delivered = job => job?.status === 'completed' && job.verification?.verified === true;
const tone = status => ({completed:'good',awaiting_approval:'warm',failed:'bad',interrupted:'bad',finished:'warm',cancelled:'bad'})[status] || '';
const clock = value => new Date(value).toLocaleTimeString('zh-CN',{hour12:false});
function span(seconds) {
  const s = Math.max(0,Math.floor(seconds));
  return [Math.floor(s/3600),Math.floor(s/60)%60,s%60].map(v=>String(v).padStart(2,'0')).join(':');
}
export function stages(job) {
  const sent = job.dispatched || job.events?.some(e=>e.title==='任务已交给团队');
  const reviewed = job.events?.some(e=>e.title==='已确认具体文件动作');
  const gate = job.status === 'awaiting_approval';
  const bad = ['finished','cancelled','failed','interrupted','cancel_requested'].includes(job.status);
  return [
    ['接收','done'],
    ['派发',sent?'done':bad?'':'now'],
    ['执行',job.runtimeStopped && job.verification?'done':job.status==='running'?'now':gate?'warn':''],
    [gate?'待审批':reviewed?'已批准':'审批',gate?'warn':reviewed?'done':''],
    ['核验',job.verification?.verified?'done':job.verification?'warn':''],
    [delivered(job)?'已交付':bad?'未交付':'交付',delivered(job)?'done':bad?'warn':''],
  ];
}
const tools = {read:'读取文件',write:'写入文件',team_members:'查询成员',team_read_messages:'读取消息',team_send_message:'发送消息',team_task_create:'创建子任务',team_task_update:'更新子任务',team_task_list:'查看任务板'};
const toolStatus = {pending:'等待中',in_progress:'执行中',completed:'已完成',failed:'失败',cancelled:'已取消'};
const roleName = role => role==='lead'?'协调员':'执行员';
export function entries(job, toolsOnly) {
  if(!job) return [];
  const items = (job.trace||[]).map(t=>({
    at:t.at, label:roleName(t.role), status:t.status,
    title:[tools[t.kind]||'其他工具',t.target,toolStatus[t.status]||'状态未知'].filter(Boolean).join(' · '),
    detail:[Object.hasOwn(tools,t.kind)?t.kind:'other','首次观测 '+clock(t.firstSeen),
      t.firstSeen!==t.at?'观测间隔 '+span((Date.parse(t.at)-Date.parse(t.firstSeen))/1000):''].filter(Boolean).join(' · ')
  }));
  if (!toolsOnly) {
    for (const t of job.transitions||[]) {
      const title = {queued:'收到任务',starting:'正在建立团队',awaiting_approval:'等待文件审批',interrupted:'任务中断，需核对',failed:'执行失败',cancelled:'已取消',cancel_requested:'正在停止'}[t.status];
      if (title) items.push({at:t.at,label:'总控',title,status:t.status});
    }
    for (const e of job.events||[]) items.push({at:e.at,label:'团队',title:e.title,detail:e.detail});
  }
  return items.reverse().sort((a,b)=>Date.parse(b.at)-Date.parse(a.at));
}
function logRow(item) {
  const row=el('li'), label=el('span',item.label,'tag');
  label.dataset.tone=tone(item.status);
  const body=el(item.detail?'details':'span');
  if(item.detail) body.append(el('summary',item.title),el('small',item.detail));
  else body.textContent=item.title;
  row.append(el('time',clock(item.at)),label,body);
  return row;
}
function agent(name, note, glyph, working) {
  const node=el('div',undefined,'agent'+(working?' working':''));
  const mark=el('span',undefined,'glyph');
  mark.append(icon(glyph));
  node.append(mark,el('strong',name),el('small',note));
  return node;
}
function diagram(job,state) {
  const nodes=[agent('Lingbo',job?'任务总控':'等待派单','voice')];
  const running=state.online && state.connected && job?.status==='running';
  for (const role of ['lead','teammate']) {
    const member=job?.members.find(m=>m.role===role);
    const calls=(job?.trace||[]).filter(t=>t.role===role);
    const working=running && calls.some(t=>t.status==='in_progress');
    const waiting=member && job.approvals.some(a=>a.member===member.name);
    const detail=waiting?'待审批':working?'工具执行中':calls.length?calls.length+' 次调用':member?(job.runtimeStopped?'已结束':'已加入'):'未分配';
    const title=role==='lead'?'协调员':'执行员';
    const executor=(job?.managed ?? state.runtime?.mode==='managed')?(role==='lead'?'Codex':'Harness'):member?.name;
    nodes.push(el('span',undefined,'link'+(member?' bound':'')+(working?' moving':'')),
      agent(member?executor||title:title,member?title+' · '+detail:detail,role==='lead'?'lead':'worker',working));
  }
  return nodes;
}
export function renderMonitor(state,job,update) {
  const executors=state.runtime?.executors, counts=[
    ['cpu','就绪执行器',executors?.length?executors.filter(e=>e.state==='ready').length+' / '+executors.length:'—'],
    ['pulse','执行中',state.jobs.filter(j=>j.status==='running').length],
    ['clock','待审批',state.jobs.reduce((n,j)=>n+j.approvals.filter(a=>a.expiresAt>Date.now()).length,0)],
    ['file','已交付任务',state.jobs.filter(delivered).length],
  ];
  update($('stats'),JSON.stringify([state.online,counts]),()=>counts.map(([key,name,n])=>{
    const card=el('div',undefined,'stat'), data=el('div');
    data.append(el('small',name),el('div',state.online?n:'—','num'));
    card.append(icon(key),data);return card;
  }));
  const metrics=state.monitor;
  $('usage').textContent=state.online&&metrics?'网关 '+metrics.gatewayMiB+' MiB  ·  '+metrics.requests+' 个模型请求进行中  ·  已运行 '+span(metrics.uptime):'暂无实时数据';
  $('history-count').textContent=state.jobs.length+' 项任务';
  $('connection').dataset.tone=state.online&&state.connected?'good':'warm';
  $('manage').textContent=state.owner && state.owner!==state.activeSessionId && state.activeSessionId?'切换角色对话':'对话与任务';
  $('task-status').dataset.tone=tone(job?.status);
  $('task-count').textContent=job?.progress?.length ? job.progress.filter(t=>t.status==='completed').length+' / '+job.progress.length+' 已完成':'';
  $('receipt').textContent=delivered(job)?'原件未变 · 文件读写已核验':'';
  if (job) {
    $('cancel').hidden= !active.has(job.status) && job.status!=='interrupted';
    const duration=((active.has(job.status)&&state.online?Date.now():Date.parse(job.updatedAt))-Date.parse(job.createdAt))/1000;
    $('elapsed').textContent=clock(job.createdAt)+' 接收  ·  用时 '+span(duration);
    const steps=stages(job);
    update($('steps'),JSON.stringify(steps),()=>steps.flatMap(([title,cls],i)=>{
      const step=el('div',undefined,'step '+cls);
      step.append(el('b',cls==='done'?'✓':i+1),el('span',title));
      return i ? [el('span',undefined,'track '+cls),step] : [step];
    }));
  }
  update($('flow'),JSON.stringify([job?.members,job?.status,job?.trace,job?.approvals.map(a=>a.member),state.runtime?.mode,state.online,state.connected]),()=>diagram(job,state));
  const rows=entries(job,state.toolsOnly);
  update($('events'),JSON.stringify([job?.id,state.toolsOnly,rows]),()=>rows.length?rows.map(logRow):[el('li',state.toolsOnly?'还没有观测到工具调用。':'派单后，这里会显示团队回执与工具调用。','empty')]);
  for(const id of ['all','tools']) $(id).setAttribute('aria-pressed',String((id==='tools')===!!state.toolsOnly));
}

// Render a small, passive Markdown subset. Never execute HTML or load links,
// images or embedded objects from model-generated files.
export function showPreview(name, text) {
  const body=$('document');
  body.replaceChildren();
  $('filename').textContent=name;
  let table;
  if(!/\.md$/i.test(name) || text.length>120000 || text.split('\n').length>2000) body.append(el('pre',text.slice(0,250000)+(text.length>250000?'\n… 预览已截断，下载可查看全文。':'')));
  else for(const line of text.split(/\r?\n/)) {
    const value=line.replaceAll('**','').trim();
    if(/^\|.*\|$/.test(value) && value.length<3000) {
      if (/^[\s|:-]+$/.test(value)) continue;
      const row=el('tr');
      for(const field of value.slice(1,-1).split('|')) row.append(el(table?'td':'th',field.trim()));
      if(!table) {table=el('table');body.append(table);}
      table.append(row);
    } else {
      table=null;
      if(value)body.append(el(value.startsWith('#')?'h3':'p',value.replace(/^#+\s+/,'')));
    }
  }
  $('preview').showModal();
  body.scrollTop=0;
}
