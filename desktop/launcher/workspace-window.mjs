// Launcher-owned window: one task workspace per application, sharing the same
// local gateway/session bridge as the character. No Node access in its renderer.
export function createWorkspaceWindow({ BrowserWindow, Menu, app, origin, version, showCharacter, isClosing = () => false }) {
  const gateway = new URL(origin);
  if (gateway.protocol !== 'http:' || gateway.hostname !== '127.0.0.1' || gateway.origin !== origin) throw new Error('Invalid workspace gateway');
  let window, opening;
  const allowed = value => { try { return new URL(value).origin === origin; } catch { return false; } };
  const focus = target => { if (target.isMinimized()) target.restore(); target.show(); target.focus(); };
  return {
    async open(team) {
      if (isClosing()) return null;
      const url = team ? teamLocation(origin,team) : origin + '/workspace';
      if (opening) {
        const opened = await opening;
        if (!team || isClosing()) return opened;
      }
      if (window && !window.isDestroyed()) {
        const target = window;
        if (team && target.webContents.getURL() !== url) await target.loadURL(url);
        if (!target.isDestroyed() && !isClosing()) focus(target);
        return target;
      }
      const target = new BrowserWindow({ title: `Lingbo ${version} · 任务工作台`, width: 1240, height: 880, minWidth: 820, minHeight: 600, show: false, backgroundColor: '#f7f6fa', webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webviewTag: false } });
      window = target;
      target.on('page-title-updated', e => e.preventDefault());
      target.setMenu(Menu.buildFromTemplate([{ label: 'Lingbo', submenu: [{ label: '显示角色与语音入口', click: showCharacter }, { type: 'separator' }, { label: '退出 Lingbo（关闭全部窗口与后台）', accelerator: 'CmdOrCtrl+Q', click: () => app.quit() }] }, { label: '编辑', submenu: [{ role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] }]));
      target.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      for (const event of ['will-navigate', 'will-redirect']) target.webContents.on(event, (e, url) => { if (!allowed(url)) e.preventDefault(); });
      target.webContents.on('will-attach-webview', e => e.preventDefault());
      target.on('closed', () => { if (window === target) window = null; });
      opening = target.loadURL(url).then(() => { if (!target.isDestroyed() && !isClosing()) focus(target); return target; }).catch(error => { if (!target.isDestroyed()) target.destroy(); throw error; }).finally(() => { opening = null; });
      return opening;
    },
  };
}

export function teamLocation(origin,{sessionId,id,alert}) {
  if (!/^[A-Za-z0-9_:.-]{1,200}$/.test(sessionId || '') || !/^team-[a-f0-9-]{36}$/.test(id || ''))
    throw new Error('Invalid team notification');
  return origin + '/teams?' + new URLSearchParams({session:sessionId,task:id,focus:alert||'accepted'});
}

// A single non-activating toast. Its static markup never contains the user's
// instruction, names of files or a URL with a session token.
export function createTeamAlerts({BrowserWindow,screen,openTeam,isClosing}) {
  let popup, timer;
  function close(){
    clearTimeout(timer);
    const target=popup;
    popup=null;
    if (target && !target.isDestroyed()) target.destroy();
  }
  async function show(message){
    const copy = new Map([
      ['accepted',['派发成功','团队已接收任务，可继续对话','查看进展']],
      ['review',['等待文件审批','写入前请核对目标路径和内容','立即审阅']],
      ['delivered',['交付已核验','可查看产物并复核报告内容','查看产物']],
    ]).get(message.alert);
    if(!copy || isClosing()) return;
    teamLocation('',message);
    close();
    const {workArea:w}=screen.getPrimaryDisplay();
    const target = popup = new BrowserWindow({
      title:'Lingbo · 团队通知', width:344,height:114,x:w.x+w.width-364,y:w.y+22,
      frame:false,show:false,resizable:false,movable:false,alwaysOnTop:true,
      skipTaskbar:true,focusable:false,backgroundColor:'#fffaff',
      webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,webviewTag:false}
    });
    target.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    target.webContents.on('will-navigate',(e,url)=>{
      e.preventDefault();
      if (popup!==target) return;
      close();
      if (url==='https://lingbo.invalid/view' && !isClosing()) openTeam(message);
    });
    target.webContents.on('will-redirect',e=>e.preventDefault());
    const html = `<!doctype html><meta charset=utf-8><meta http-equiv="Content-Security-Policy" content="default-src 'none';style-src 'unsafe-inline'">
    <style>*{box-sizing:border-box}body{margin:0;background:linear-gradient(110deg,#f3efff,white);font:13px 'Microsoft YaHei UI',sans-serif;color:#312447;border:1px solid #ddd3ff;padding:14px 18px;height:114px}
    strong{font-size:16px}b{font-size:12px;color:#7150cb;margin-right:12px}p{color:#655e78;margin:7px 0}a{color:#6647c8;text-decoration:none;font-weight:600}a:first-child{float:right;font-size:16px}</style>
    <a href="https://lingbo.invalid/close" aria-label="关闭">×</a><b>Lingbo</b><strong>${copy[0]}</strong><p>${copy[1]}</p><a href="https://lingbo.invalid/view">${copy[2]} →</a>`;
    try {
      await target.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html));
      if (target!==popup || target.isDestroyed()) return;
      if (isClosing()) return close();
      target.showInactive();
      timer=setTimeout(close, message.alert==='review'?15000:8000);
      timer.unref?.();
    } catch (error) { if (target===popup) { close(); throw error; } }
  }
  return {show,close};
}
