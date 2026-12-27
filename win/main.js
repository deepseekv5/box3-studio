// Box3 Studio — Electron 客户端外壳（macOS / Windows 通用，Chromium 内核）
// 用 ELECTRON_RUN_AS_NODE 起内置服务（server.mjs），BrowserWindow 载入 127.0.0.1 页面
const { app, BrowserWindow, shell, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const net = require('net');
const http = require('http');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const RES_DIR = path.join(__dirname, 'resources');
const IS_MAC = process.platform === 'darwin';
let serverProc = null;
let mainWin = null;
let logFd = null;
let serverPort = 43610;

/* ---------------- 1.9.0：应用内更新控制通道（仅 127.0.0.1 + token） ---------------- */
const CTL_TOKEN = crypto.randomBytes(16).toString('hex');
let ctlServer = null;
let ctlPort = 0;
function shq(s) { return "'" + String(s).replace(/'/g, "'\\''") + "'"; }
function startCtlServer() {
  return new Promise((resolve) => {
    ctlServer = http.createServer((req, res) => {
      const reply = (code, obj) => { try { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); } catch { /* ignore */ } };
      if (req.method !== 'POST' || req.url !== '/relaunch') return reply(404, { ok: false, error: 'not found' });
      if (req.headers['x-ctl-token'] !== CTL_TOKEN) return reply(403, { ok: false, error: 'forbidden' });
      let raw = '';
      req.on('data', (c) => { raw += c; if (raw.length > 65536) req.destroy(); });
      req.on('end', () => {
        let b = {};
        try { b = JSON.parse(raw || '{}'); } catch { /* ignore */ }
        try {
          const msg = relaunchForUpdate(String(b.zipPath || ''), String(b.version || ''));
          reply(200, { ok: true, message: msg });
          setTimeout(() => { try { app.quit(); } catch { /* ignore */ } setTimeout(() => app.exit(0), 2000); }, 120);
        } catch (e) { reply(500, { ok: false, error: String((e && e.message) || e) }); }
      });
    });
    ctlServer.on('error', () => resolve(0));
    ctlServer.listen(0, '127.0.0.1', () => { ctlPort = ctlServer.address().port; resolve(ctlPort); });
  });
}
/** 退出后由分离的安装脚本替换应用并重新启动（macOS：ditto 解压 → 替换 .app；Windows：PowerShell 解压 → 覆盖安装目录） */
function relaunchForUpdate(zipPath, version) {
  if (!zipPath || !/\.zip$/i.test(zipPath)) throw new Error('更新包路径无效');
  if (!fs.existsSync(zipPath)) throw new Error('更新包不存在：' + zipPath);
  if (!app.isPackaged) throw new Error('开发模式（未打包）不支持应用内更新');
  if (IS_MAC) {
    const appBundle = path.resolve(process.execPath, '..', '..', '..');
    if (!/\.app$/.test(appBundle) || !fs.existsSync(appBundle)) throw new Error('当前不是 .app 方式运行，无法应用内更新');
    try { fs.accessSync(path.dirname(appBundle), fs.constants.W_OK); } catch { throw new Error('应用所在目录不可写：请先把 Box3 Studio 拖进「应用程序」再更新'); }
    const script = [
      'set -e',
      'APP=' + shq(appBundle),
      'ZIP=' + shq(zipPath),
      'PID=' + process.pid,
      'i=0; while kill -0 $PID 2>/dev/null && [ $i -lt 160 ]; do sleep 0.5; i=$((i+1)); done',
      'sleep 0.5',
      // 1.11.0：替换前彻底结束旧版主进程与残留后台服务，避免旧实例继续占用端口 / 抢占单实例锁
      'pkill -f "$APP/Contents/Resources/app/resources/server.mjs" 2>/dev/null || true',
      'pkill -f "$APP/Contents/MacOS/Box3 Studio" 2>/dev/null || true',
      'sleep 0.5',
      'TMP="$(mktemp -d /tmp/b3upd.XXXXXX)"',
      'ditto -x -k "$ZIP" "$TMP"',
      'NEW="$(/usr/bin/find "$TMP" -maxdepth 3 -name "*.app" -type d -print -quit)"',
      'if [ -z "$NEW" ]; then /usr/bin/open -R "$ZIP"; exit 1; fi',
      'xattr -dr com.apple.quarantine "$NEW" 2>/dev/null || true',
      'NEW2="$APP.__new__"; OLD="$APP.__old__"',
      'rm -rf "$NEW2" "$OLD"',
      'if ditto "$NEW" "$NEW2" && mv "$APP" "$OLD" && mv "$NEW2" "$APP"; then',
      '  rm -rf "$OLD" "$TMP"',
      '  xattr -dr com.apple.quarantine "$APP" 2>/dev/null || true',
      '  /usr/bin/open -n "$APP"',
      '  exit 0',
      'fi',
      'if [ -d "$OLD" ] && [ ! -d "$APP" ]; then mv "$OLD" "$APP" || true; fi',
      'rm -rf "$NEW2" "$TMP"',
      '/usr/bin/open -R "$ZIP"',
    ].join('\n');
    const p = spawn('/bin/bash', ['-c', script], { detached: true, stdio: 'ignore' });
    p.unref();
    return '正在退出并安装更新，完成后会自动重启 Box3 Studio…';
  }
  // Windows
  const exe = process.execPath;
  const dir = path.dirname(exe);
  const psq = (s) => "'" + String(s).replace(/'/g, "''") + "'";
  const script = [
    '$ErrorActionPreference = "SilentlyContinue"',
    'Start-Sleep -Milliseconds 800',
    '$zip = ' + psq(zipPath),
    '$dst = ' + psq(dir),
    '$exe = ' + psq(exe),
    '$me = ' + process.pid,
    'for ($i = 0; $i -lt 120; $i++) { if (-not (Get-Process -Id $me -ErrorAction SilentlyContinue)) { break }; Start-Sleep -Milliseconds 300 }',
    'Start-Sleep -Milliseconds 500',
    // 1.11.0：结束残留的旧版后台服务与旧主进程，避免旧实例占用端口
    'Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine -like ("*" + $dst + "*server.mjs*") } | ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } catch {} }',
    'Get-Process -Name "Box3 Studio" -ErrorAction SilentlyContinue | ForEach-Object { try { if ($_.Path -and $_.Path.StartsWith($dst, [System.StringComparison]::OrdinalIgnoreCase)) { Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue } } catch {} }',
    'Start-Sleep -Milliseconds 500',
    '$tmp = Join-Path $env:TEMP ("b3upd_" + [guid]::NewGuid().ToString("N").Substring(0,8))',
    'Expand-Archive -LiteralPath $zip -DestinationPath $tmp -Force',
    '$src = Join-Path $tmp "Box3 Studio"',
    'if (-not (Test-Path -LiteralPath $src)) { $src = $tmp }',
    'Get-ChildItem -LiteralPath $src -Force | ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination $dst -Recurse -Force }',
    'Remove-Item -LiteralPath $tmp -Recurse -Force',
    'Start-Process -FilePath $exe',
  ].join('\r\n');
  const ps1Path = path.join(os.tmpdir(), 'b3upd-' + Date.now() + '.ps1');
  fs.writeFileSync(ps1Path, '\uFEFF' + script, 'utf8');
  const p = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ps1Path], { detached: true, stdio: 'ignore', windowsHide: true });
  p.unref();
  return '正在退出并安装更新，完成后会自动重启 Box3 Studio…';
}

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
  const env = {
    ...process.env, ELECTRON_RUN_AS_NODE: '1', BOX3_STUDIO_PORT: String(port), BOX3_PARENT_PID: String(process.pid),
    ...(ctlPort ? { BOX3_APP_CTL: JSON.stringify({ port: ctlPort, token: CTL_TOKEN }) } : {}),
  };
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

/** 1.11.0：启动时清理同安装目录残留的旧版后台服务（异常退出 / 旧版升级遗留），避免旧代码占着默认端口导致新版被挤到别的端口 */
function killStaleServers() {
  if (!app.isPackaged) return 0;
  const needle = path.join(RES_DIR, 'server.mjs');
  const victims = [];
  try {
    if (process.platform === 'win32') {
      const psq2 = "'" + String(RES_DIR).replace(/'/g, "''") + "'";
      const ps = `$dst = ${psq2}; Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine -like ('*' + $dst + '*server.mjs*') -and $_.ProcessId -ne ${process.pid} } | ForEach-Object { try { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue } catch {} }`;
      spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ps], { timeout: 6000, windowsHide: true });
      return 0;
    }
    const out = (spawnSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8', timeout: 4000 }).stdout || '');
    for (const line of out.split('\n')) {
      const m = line.trim().match(/^(\d+)\s+(.*)$/);
      if (!m) continue;
      const pid = Number(m[1]);
      if (!pid || pid === process.pid) continue;
      if (m[2].includes(needle)) victims.push(pid);
    }
    for (const pid of victims) { try { process.kill(pid, 'SIGTERM'); } catch { /* ignore */ } }
    if (victims.length) {
      const end = Date.now() + 900;
      while (Date.now() < end) {
        let alive = false;
        try { process.kill(victims[0], 0); alive = true; } catch { alive = false; }
        if (!alive) break;
        spawnSync('sleep', ['0.1']);
      }
      for (const pid of victims) { try { process.kill(pid, 'SIGKILL'); } catch { /* ignore */ } }
    }
  } catch { /* 清理失败不阻断启动 */ }
  return victims.length;
}

// 1.10.0：所有外部链接（含 BoxPlay 登授权页 / 发布确认页）统一用系统默认浏览器打开（macOS 上即用户默认的 Chrome）
// 不再使用内嵌授权窗口，避免账号登录被内嵌 WebView 拦截或无法使用浏览器里已登录的账号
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
    if (/^https?:\/\//i.test(url)) shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(`http://127.0.0.1:${serverPort}`)) {
      e.preventDefault();
      if (/^https?:\/\//i.test(url)) shell.openExternal(url).catch(() => {});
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
  app.whenReady().then(async () => {
    setupMenu();
    await startCtlServer();
    // 1.11.0：先清理残留旧版后台服务，再进入窗口创建（保证新实例拿到默认端口 43610）
    try { if (killStaleServers()) await new Promise((r) => setTimeout(r, 250)); } catch { /* ignore */ }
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