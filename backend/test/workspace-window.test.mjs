import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createWorkspaceWindow, createTeamAlerts } from '../../desktop/launcher/workspace-window.mjs';

function fixture({ fail = false } = {}) {
  const windows = []; let loads = 0, quits = 0, characterShows = 0, closing = false;
  class Window extends EventEmitter {
    constructor(options) { super(); this.options = options; this.webContents = new EventEmitter(); this.webContents.setWindowOpenHandler = fn => { this.popup = fn; }; windows.push(this); }
    setMenu(menu) { this.menu = menu; } isDestroyed() { return !!this.destroyed; } isMinimized() { return !!this.minimized; } restore() { this.minimized = false; } show() { this.shown = true; } focus() { this.focused = true; }
    async loadURL(url) { loads++; this.url = url; await Promise.resolve(); if (fail) throw Error('load failed'); }
    destroy() { this.destroyed = true; this.emit('closed'); }
  }
  const controller = createWorkspaceWindow({ BrowserWindow: Window, Menu: { buildFromTemplate: m => m }, app: { quit: () => quits++ }, origin: 'http://127.0.0.1:39850', version: 'fixture', showCharacter: () => characterShows++, isClosing: () => closing });
  return { controller, windows, counts: () => ({ loads, quits, characterShows }), close: () => { closing = true; } };
}
test('workspace is one native window across simultaneous entry and repeated activation; menu exits entire app', async () => {
  const f = fixture(); const [a,b] = await Promise.all([f.controller.open(),f.controller.open()]); assert.equal(a,b); assert.equal(f.windows.length,1); assert.equal(f.counts().loads,1);
  a.minimized = true; assert.equal(await f.controller.open(),a); assert.equal(a.minimized,false);
  a.menu[0].submenu[0].click(); a.menu[0].submenu[2].click(); assert.equal(f.counts().quits,1); assert.equal(f.counts().characterShows,1);
  a.destroy(); assert.notEqual(await f.controller.open(),a); f.close(); assert.equal(await f.controller.open(),null);
});
test('workspace denies external navigation, new windows and webviews without weakening character microphone permissions', async () => {
  const f = fixture(), w = await f.controller.open(); assert.deepEqual(w.options.webPreferences,{nodeIntegration:false,contextIsolation:true,sandbox:true,webviewTag:false}); assert.equal(w.popup({url:'https://example.com'}).action,'deny');
  for (const event of ['will-navigate','will-redirect']) for (const [url, denied] of [['http://127.0.0.1:39850/',false],['http://127.0.0.1:39851/',true],['https://example.com',true],['file:///C:/private.txt',true],['javascript:alert(1)',true]]) { let prevented = false; w.webContents.emit(event,{preventDefault:()=>{prevented=true;}},url); assert.equal(prevented,denied); }
  let blocked = false; w.webContents.emit('will-attach-webview',{preventDefault:()=>{blocked=true;}}); assert.equal(blocked,true);
});
test('failed window load is cleaned up and can be retried; non-loopback origins are rejected', async () => {
  const f = fixture({fail:true}); await assert.rejects(f.controller.open(),/load failed/); assert.equal(f.windows[0].destroyed,true); await assert.rejects(f.controller.open(),/load failed/); assert.equal(f.windows.length,2);
  for (const origin of ['https://example.com','file:///C:/','http://localhost:3850','http://127.0.0.1:3850/path']) assert.throws(()=>createWorkspaceWindow({origin}),/Invalid/);
});

test('a team notification replaces the previous one without stealing focus and routes only its own task',async()=>{
  const opened=[],windows=[];
  class Toast extends EventEmitter {
    constructor(options){
      super();
      assert.equal(options.focusable,false);
      assert.equal(options.webPreferences.sandbox,true);
      this.webContents=new EventEmitter();
      this.webContents.setWindowOpenHandler=fn=>{this.popup=fn;};
      windows.push(this);
    }
    async loadURL(url){ this.url=decodeURIComponent(url); }
    showInactive(){ this.shown=true; }
    destroy(){ this.destroyed=true; }
    isDestroyed(){ return !!this.destroyed; }
    click(url){
      let prevented=false;
      this.webContents.emit('will-navigate',{preventDefault(){prevented=true;}},url);
      assert.equal(prevented,true);
    }
  }
  const alerts=createTeamAlerts({BrowserWindow:Toast,screen:{getPrimaryDisplay:()=>({workArea:{width:1280,height:800,x:0,y:0}})},openTeam:m=>opened.push(m),isClosing:()=>false});
  const item={id:'team-'+crypto.randomUUID(),sessionId:'private-session',alert:'accepted'};
  try {
    await alerts.show(item);
    assert.equal(windows[0].shown,true);
    assert.equal(windows[0].url.includes(item.sessionId),false);
    assert.equal(windows[0].url.includes(item.id),false);
    assert.equal(windows[0].popup().action,'deny');
    const review={...item,alert:'review'};
    await alerts.show(review);
    assert.equal(windows[0].destroyed,true);
    windows[0].click('https://lingbo.invalid/view');
    assert.equal(opened.length,0);
    windows[1].click('https://lingbo.invalid/view');
    assert.deepEqual(opened,[review]);
    await alerts.show({...item,alert:'delivered'});
    windows[2].click('https://example.com/');
    assert.equal(windows[2].destroyed,true);
    assert.equal(opened.length,1);
    const card={type:'lingbo.card',id:'agent-123',group:'running',label:'QA',status:'执行中',
      phases:[{label:'A',phase:'returned'},{label:'B',phase:'waiting'}],request:'sensitive'};
    await alerts.show(card);
    assert.ok(windows[3].shown);
    assert.match(windows[3].url,/✓ A → ○ B/);
    assert.doesNotMatch(windows[3].url,/sensitive|agent-123/);
    windows[3].click('https://lingbo.invalid/view');
    assert.deepEqual(opened.at(-1),{hub:true,id:card.id});
    await alerts.show(card);
    assert.equal(windows.length,4);
    await alerts.show({...card,group:'done',status:'已返回'});
    assert.equal(windows.length,5);
  } finally { alerts.close(); }
});

test('clicking a notification reuses the existing workspace and selects its owner and task',async()=>{
  const f=fixture(),w=await f.controller.open();
  w.webContents.getURL=()=>w.url;
  const task={id:'team-'+crypto.randomUUID(),sessionId:'actor:1',alert:'delivered'};
  assert.equal(await f.controller.open(task),w);
  const url=new URL(w.url);
  assert.equal(url.searchParams.get('task'),task.id);
  assert.equal(url.searchParams.get('focus'),'delivered');
  assert.equal(f.windows.length,1);
  assert.equal(await f.controller.open(task),w);
  assert.equal(f.counts().loads,2);
});
