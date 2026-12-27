// Box3 Studio — Electron 客户端外壳（macOS / Windows 通用，Chromium 内核）
// 用 ELECTRON_RUN_AS_NODE 起内置服务（server.mjs），BrowserWindow 载入 127.0.0.1 页面
const { app, BrowserWindow, shell, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const net = require('net');
const { spawn } = require('child_process');

const RES_DIR = path.join(__dirname, 'resources');
const IS_MAC = process.platform === 'darwin';
let serverProc = null;
let mainWin = null;
let authWin = null;
let logFd = null;
let serverPort = 43610;

function openLogFile() {
  try {
    const dir = path.join(app.getPath('userData'), 'logs');
    fs.mkdirSync(dir, { recursive: true });
    return path.join(dir, 'server.log');
  } catch { return null; }
}

function isPortFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.once('listening', () => srv.close(() => resolve(true)));
    srv.listen(port, '127.0.0.1');
  });
}
async function pickPort() {
  for (let p = 43610; p < 43640; p++) {
    if (await isPortFree(p)) return p;
  }
  return 43610;
}

function startServer(port) {
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', BOX3_STUDIO_PORT: String(port) };
  let stdio = 'ignore';
  const lf = openLogFile();
  if (lf) {
    try { logFd = fs.openSync(lf, 'a'); stdio = ['ignore', logFd, logFd]; } catch { /* ignore */ }
  }
  serverProc = spawn(process.execPath, [path.join(RES_DIR, 'server.mjs')], { cwd: RES_DIR, env, stdio, windowsHide: true });
  serverProc.on('exit', () => { serverProc = null; });
}

function health(port) {
  return new Promise((resolve) => {
    const req = net.connect(port, '127.0.0.1');
    const done = (ok) => { try { req.destroy(); } catch { /* ignore */ } resolve(ok); };
    req.setTimeout(800, () => done(false));
    req.once('connect', () => done(true));
    req.once('error', () => done(false));
  });
}
async function waitServer(port, ms = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await health(port)) return true;
    await new Promise((r) => setTimeout(r, 180));
  }
  return false;
}

function isBoxPlayUrl(url) {
  try { return /(^|\.)dao3\.fun$/i.test(new URL(url).hostname); } catch { return false; }
}

// BoxPlay 授权页：在客户端内的独立窗口打开（内嵌授权，不走外部浏览器）
function openAuthWindow(url) {
  if (authWin && !authWin.isDestroyed()) {
    authWin.loadURL(url);
    authWin.show();
    authWin.focus();
    return;
  }
  authWin = new BrowserWindow({
    width: 560, height: 760, minWidth: 420, minHeight: 560,
    parent: mainWin || undefined,
    title: 'BoxPlay 账号授权',
    backgroundColor: '#0b0d12',
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, spellcheck: false },
  });
  authWin.setMenuBarVisibility(false);
  authWin.on('closed', () => { authWin = null; });
  authWin.webContents.setWindowOpenHandler(({ url: u }) => {
    if (isBoxPlayUrl(u)) { authWin.loadURL(u); return { action: 'deny' }; }
    if (/^https?:\/\//i.test(u)) shell.openExternal(u).catch(() => {});
    return { action: 'deny' };
  });
  authWin.loadURL(url);
}

async function createWindow() {
  serverPort = await pickPort();
  startServer(serverPort);
  await waitServer(serverPort);

  const opts = {
    width: 1440, height: 900, minWidth: 1120, minHeight: 720,
    backgroundColor: '#08080a',
    show: false,
    title: 'Box3 Studio',
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, spellcheck: false },
  };
  if (IS_MAC) {
    // macOS：隐藏原生标题栏，红绿灯内嵌到顶栏左侧（CSS 用 body.is-electron-mac 留白）
    opts.titleBarStyle = 'hiddenInset';
    opts.trafficLightPosition = { x: 16, y: 17 };
  } else {
    opts.icon = path.join(RES_DIR, 'icon.ico');
    opts.titleBarStyle = 'hidden';
    opts.titleBarOverlay = { color: '#0a0a0a', symbolColor: '#d6d6d6', height: 46 };
  }
  const win = new BrowserWindow(opts);
  mainWin = win;
  win.setMenuBarVisibility(false);
  win.once('ready-to-show', () => { win.show(); });
  win.on('closed', () => { if (mainWin === win) mainWin = null; });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isBoxPlayUrl(url)) { openAuthWindow(url); return { action: 'deny' }; }
    if (/^https?:\/\//i.test(url)) shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(`http://127.0.0.1:${serverPort}`)) {
      e.preventDefault();
      if (isBoxPlayUrl(url)) openAuthWindow(url);
      else if (/^https?:\/\//i.test(url)) shell.openExternal(url).catch(() => {});
    }
  });
  win.loadURL(`http://127.0.0.1:${serverPort}/`);
}

function setupMenu() {
  if (!IS_MAC) { Menu.setApplicationMenu(null); return; }
  // macOS 必须有应用菜单，否则 ⌘C/⌘V/⌘Q 等快捷键不可用
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Box3 Studio', submenu: [
      { role: 'about', label: '关于 Box3 Studio' }, { type: 'separator' },
      { role: 'hide', label: '隐藏 Box3 Studio' }, { role: 'hideOthers', label: '隐藏其他' }, { role: 'unhide', label: '全部显示' },
      { type: 'separator' }, { role: 'quit', label: '退出 Box3 Studio' },
    ] },
    { label: '编辑', submenu: [
      { role: 'undo', label: '撤销' }, { role: 'redo', label: '重做' }, { type: 'separator' },
      { role: 'cut', label: '剪切' }, { role: 'copy', label: '拷贝' }, { role: 'paste', label: '粘贴' }, { role: 'selectAll', label: '全选' },
    ] },
    { label: '窗口', submenu: [
      { role: 'minimize', label: '最小化' }, { role: 'zoom', label: '缩放' }, { type: 'separator' },
      { role: 'togglefullscreen', label: '切换全屏幕' }, { role: 'close', label: '关闭窗口' },
    ] },
  ]));
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWin) {
      if (mainWin.isMinimized()) mainWin.restore();
      mainWin.show();
      mainWin.focus();
    }
  });
  app.whenReady().then(() => {
    setupMenu();
    createWindow();
  });
  app.on('activate', () => {
    if (!mainWin) createWindow();
  });
  app.on('window-all-closed', () => { app.quit(); });
  app.on('before-quit', () => {
    if (serverProc) {
      try { serverProc.kill(); } catch { /* ignore */ }
      serverProc = null;
    }
    if (logFd) { try { fs.closeSync(logFd); } catch { /* ignore */ } logFd = null; }
  });
}