// Box3 Studio · 全局工作台层（1.7.0）
// 命令面板（⌘K）、快捷键一览、主题/密度/动效/字号、状态栏时钟与在线检测、全局错误提示、
// 版本更新提示、首次使用引导、项目统计/备份/复制/改名/定位、系统信息、服务事件、全局搜索。
import { icon } from './icons.js';

const PREFS_KEY = 'b3.studio.prefs.v1';
const UPDATE_KEY = 'b3.studio.update.v1';
const THEMES = [
  { id: 'studio', name: '石墨 · 靛蓝（默认）' },
  { id: 'amber', name: '曜石 · 琥珀金' },
  { id: 'ocean', name: '深海 · 青蓝' },
  { id: 'forest', name: '墨林 · 翡翠' },
  { id: 'contrast', name: '高对比 · 黑金' },
];
const DEFAULTS = { theme: 'studio', density: 'normal', motion: 'full', zoom: 1, tips: 0 };

let ctx = null;
let prefs = { ...DEFAULTS };

function loadPrefs() {
  try { prefs = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') }; } catch { prefs = { ...DEFAULTS }; }
  if (!THEMES.some((t) => t.id === prefs.theme)) prefs.theme = 'studio';
  if (!['normal', 'compact'].includes(prefs.density)) prefs.density = 'normal';
  if (!['full', 'reduce'].includes(prefs.motion)) prefs.motion = 'full';
  prefs.zoom = Math.min(1.25, Math.max(0.85, Number(prefs.zoom) || 1));
}
function savePrefs() { try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* ignore */ } }

function applyPrefs() {
  const root = document.documentElement;
  root.dataset.theme = prefs.theme;
  root.dataset.density = prefs.density;
  root.dataset.motion = prefs.motion;
  document.body.style.zoom = prefs.zoom === 1 ? '' : String(prefs.zoom);
}

/* ------------------------------- 小工具 ------------------------------- */
function pad(n) { return String(n).padStart(2, '0'); }
function fmtClock(d = new Date()) { return `${pad(d.getHours())}:${pad(d.getMinutes())}`; }
function fmtBytes(n) {
  n = Number(n) || 0;
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB';
  return (n / 1073741824).toFixed(2) + ' GB';
}
function fmtDur(sec) {
  sec = Math.max(0, Math.floor(Number(sec) || 0));
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
  if (d) return `${d} 天 ${h} 小时`;
  if (h) return `${h} 小时 ${m} 分`;
  if (m) return `${m} 分 ${sec % 60} 秒`;
  return `${sec} 秒`;
}
function fmtDateTime(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function esc(s) { return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* 降级 */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.append(ta); ta.select();
    const ok = document.execCommand('copy'); ta.remove(); return ok;
  } catch { return false; }
}
function cmpSemver(a, b) {
  const pa = String(a || '').replace(/^v/, '').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = String(b || '').replace(/^v/, '').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0) ? 1 : -1; }
  return 0;
}
function openUrl(url) { return ctx.api('/api/open-url', { method: 'POST', body: { url } }).catch(() => {}); }
function isMap() { return ctx.state.project?.kind === 'map' || !!ctx.state.project?.map?.box3Import; }

/* ------------------------------- 偏好动作 ------------------------------- */
function setTheme(id, silent) {
  if (!THEMES.some((t) => t.id === id)) return;
  prefs.theme = id; savePrefs(); applyPrefs();
  if (!silent) ctx.toast('主题：' + (THEMES.find((t) => t.id === id)?.name || id), 'ok');
}
function cycleTheme() {
  const i = THEMES.findIndex((t) => t.id === prefs.theme);
  setTheme(THEMES[(i + 1) % THEMES.length].id);
}
function setDensity(d) { prefs.density = d === 'compact' ? 'compact' : 'normal'; savePrefs(); applyPrefs(); ctx.toast('界面密度：' + (prefs.density === 'compact' ? '紧凑' : '舒适'), 'ok'); }
function setMotion(m) { prefs.motion = m === 'reduce' ? 'reduce' : 'full'; savePrefs(); applyPrefs(); ctx.toast('动效：' + (prefs.motion === 'reduce' ? '已减少' : '默认'), 'ok'); }
function setZoom(z, silent) {
  prefs.zoom = Math.round(Math.min(1.25, Math.max(0.85, z)) * 100) / 100; savePrefs(); applyPrefs();
  if (!silent) ctx.toast('界面缩放 ' + Math.round(prefs.zoom * 100) + '%', 'ok');
}
function zoomStep(dir) {
  const steps = [0.85, 0.9, 0.95, 1, 1.05, 1.1, 1.15, 1.2, 1.25];
  let best = 0;
  for (let i = 0; i < steps.length; i++) if (Math.abs(steps[i] - prefs.zoom) < Math.abs(steps[best] - prefs.zoom)) best = i;
  setZoom(steps[Math.max(0, Math.min(steps.length - 1, best + dir))]);
}
function toggleFullscreen() {
  if (!document.fullscreenElement) {
    const p = document.documentElement.requestFullscreen?.();
    if (p && p.catch) p.catch(() => ctx.toast('当前环境不支持全屏', 'err'));
  } else document.exitFullscreen?.();
}

/* ------------------------------- 项目操作 ------------------------------- */
function currentProject() { return ctx.state.project; }
async function refreshHomeIfNeeded() {
  try { ctx.state.config = await ctx.api('/api/config'); } catch { /* ignore */ }
  if (ctx.state.view === 'home') ctx.showHome(); else if (ctx.state.view === 'world') ctx.showWorld();
  // 只刷新项目列表：重新渲染首页会重建整个 home（不离开当前视图时安全）
}
async function actRename() {
  const p = currentProject();
  if (!p) { ctx.toast('先打开一个项目', 'err'); return; }
  const title = await ctx.promptModal('重命名项目', { label: '项目名称', value: p.title || p.name, placeholder: '新的项目名称', okText: '保存' });
  if (!title) return;
  try {
    const r = await ctx.api(`/api/projects/${p.id}/rename`, { method: 'POST', body: { title } });
    ctx.state.project = r.project; if (ctx.state.projectData) ctx.state.projectData.project = r.project;
    const nameEl = document.querySelector('#proj-chip .pj-name'); if (nameEl) nameEl.textContent = r.project.title || r.project.name;
    ctx.toast('已重命名为「' + (r.project.title || r.project.name) + '」', 'ok');
    ctx.refreshConfig && ctx.refreshConfig();
  } catch (e) { ctx.toast('重命名失败：' + e.message, 'err'); }
}
async function actDuplicate() {
  const p = currentProject();
  if (!p) { ctx.toast('先打开一个项目', 'err'); return; }
  const ok = await ctx.confirmModal('复制项目', `把「${p.title || p.name}」完整复制一份到同目录（自动跳过 node_modules / dist）。`, '复制', false);
  if (!ok) return;
  ctx.toast('正在复制…');
  try {
    const r = await ctx.api(`/api/projects/${p.id}/duplicate`, { method: 'POST', body: {} });
    ctx.toast(`已复制为「${r.project.title || r.project.name}」`, 'ok');
    ctx.refreshConfig && ctx.refreshConfig();
  } catch (e) { ctx.toast('复制失败：' + e.message, 'err'); }
}
async function actBackup(silent) {
  const p = currentProject();
  if (!p) { ctx.toast('先打开一个项目', 'err'); return; }
  if (!silent) ctx.toast('正在打包备份…');
  try {
    const r = await ctx.api(`/api/projects/${p.id}/backup`, { method: 'POST', body: {} });
    ctx.toast(`已备份：${r.name}（${fmtBytes(r.size)}）`, 'ok');
  } catch (e) { ctx.toast('备份失败：' + e.message, 'err'); }
}
async function actReveal() {
  const p = currentProject();
  if (!p) { ctx.toast('先打开一个项目', 'err'); return; }
  try { await ctx.api(`/api/projects/${p.id}/reveal`, { method: 'POST', body: {} }); } catch (e) { ctx.toast(e.message, 'err'); }
}
async function actStats() {
  const p = currentProject();
  if (!p) { ctx.toast('先打开一个项目', 'err'); return; }
  let st;
  try { st = (await ctx.api(`/api/projects/${p.id}/stats`)).stats; } catch (e) { ctx.toast('读取统计失败：' + e.message, 'err'); return; }
  const grid = [
    ['项目类型', st.kind === 'map' ? '神岛地图' : 'Box3 工程'],
    ['文件总数', String(st.files)],
    ['占用体积', fmtBytes(st.bytes)],
    ['脚本文件', String(st.scripts)],
    ['脚本行数', st.scriptLines ? st.scriptLines.toLocaleString() : '—'],
    ['模型', String(st.models)],
    ['音频', String(st.audios)],
    ['图片', String(st.images)],
    st.kind === 'map' ? ['体素', (st.voxels || 0).toLocaleString()] : ['场景', String(st.scenes || 0)],
    st.kind === 'map' ? ['方块种类', String(st.distinct || 0)] : ['Voxa 模型', String(st.voxa || 0)],
    st.kind === 'map' && Array.isArray(st.shape) ? ['地图尺寸', st.shape.join(' × ')] : ['—', '—'],
  ].filter(([k]) => k !== '—');
  const extEntries = Object.entries(st.byExt || {}).sort((a, b) => b[1] - a[1]).slice(0, 8);
  const maxExt = Math.max(1, ...extEntries.map((x) => x[1]));
  const body = [
    ctx.h('div', { class: 'stat-grid' }, ...grid.map(([k, v]) => ctx.h('div', { class: 'stat-cell' }, ctx.h('i', null, k), ctx.h('b', null, v)))),
    extEntries.length ? ctx.h('div', { class: 'stat-ext' },
      ctx.h('div', { class: 'stat-sub' }, '文件类型占用'),
      ...extEntries.map(([ext, size]) => ctx.h('div', { class: 'bar-row' },
        ctx.h('span', { class: 'bar-label mono' }, ext),
        ctx.h('span', { class: 'bar-track' }, ctx.h('span', { class: 'bar-fill', style: { width: Math.max(3, Math.round((size / maxExt) * 100)) + '%' } })),
        ctx.h('span', { class: 'bar-val mono' }, fmtBytes(size)),
      )),
    ) : null,
  ];
  ctx.customModal({
    title: '项目统计', subtitle: p.path, width: 560, body,
    actions: (close) => [
      ctx.h('button', { class: 'btn ghost', onclick: () => close(null) }, '关闭'),
      ctx.h('button', { class: 'btn', onclick: () => { actReveal(); } }, '在文件夹中显示'),
    ],
  });
}
async function actBackups() {
  let r;
  try { r = await ctx.api('/api/backups'); } catch (e) { ctx.toast(e.message, 'err'); return; }
  const rows = r.backups.length ? r.backups.map((b) => ctx.h('div', { class: 'bk-row' },
    ctx.h('span', { class: 'bk-ico' }, icon('layers', 14)),
    ctx.h('div', { class: 'bk-main' }, ctx.h('b', { class: 'mono' }, b.file), ctx.h('i', null, `${fmtBytes(b.size)} · ${fmtDateTime(b.at)}`)),
    ctx.h('button', { class: 'btn sm', onclick: async () => { try { await copyText(r.dir + '/' + b.file); ctx.toast('已复制备份路径', 'ok'); } catch { /* ignore */ } } }, '复制路径'),
    ctx.h('button', { class: 'btn sm ghost', onclick: async (e) => {
      try { await ctx.api('/api/backups/' + encodeURIComponent(b.file), { method: 'DELETE' }); e.target.closest('.bk-row').remove(); ctx.toast('已删除备份', 'ok'); }
      catch (err) { ctx.toast(err.message, 'err'); }
    } }, '删除'),
  )) : [ctx.h('div', { class: 'modal-text' }, '还没有备份。打开项目后在命令面板（⌘K）搜索「备份项目」即可打包一份 zip（自动保留最近 12 份）。')];
  ctx.customModal({
    title: '项目备份', subtitle: r.dir, width: 560,
    body: [ctx.h('div', { class: 'bk-list' }, ...rows)],
    actions: (close) => [ctx.h('button', { class: 'btn ghost', onclick: () => close(null) }, '关闭')],
  });
}

/* ------------------------------- 系统信息 / 事件 ------------------------------- */
async function actSystemInfo() {
  let si;
  try { si = await ctx.api('/api/system-info'); } catch (e) { ctx.toast(e.message, 'err'); return; }
  const grid = [
    ['Box3 Studio', 'v' + si.app.version],
    ['操作系统', `${si.os.platform} ${si.os.release} (${si.os.arch})`],
    ['处理器', `${si.cpu.model} · ${si.cpu.cores} 核`],
    ['内存', `可用 ${fmtBytes(si.mem.free)} / 共 ${fmtBytes(si.mem.total)}`],
    ['Studio 占用', `常驻 ${fmtBytes(si.mem.rss)} · 堆 ${fmtBytes(si.mem.heapUsed)}`],
    ['Studio 运行时长', fmtDur(si.uptime.process)],
    ['系统运行时长', fmtDur(si.uptime.system)],
    ['Node.js', 'v' + si.runtime.node],
    ['Electron', si.runtime.electron || '—'],
    ['Chromium', si.runtime.chrome || '—'],
    ['内嵌 npm', si.runtime.npmEmbedded ? '已内嵌' : '未内嵌'],
    ['内嵌 BoxPlay', si.runtime.boxplayEmbedded ? '已内嵌' : '未内嵌'],
    ['项目数', String(si.projects)],
    ['工作区', `${si.paths.workspace}（${fmtBytes(si.workspaceBytes)}）`],
    ['配置目录', si.paths.config],
  ];
  const diag = JSON.stringify({ app: si.app, os: si.os, runtime: si.runtime, paths: si.paths, projects: si.projects }, null, 2);
  const body = [
    ctx.h('div', { class: 'kv-list' }, ...grid.map(([k, v]) => ctx.h('div', { class: 'kv-row' }, ctx.h('i', null, k), ctx.h('span', { class: 'mono' }, v)))),
  ];
  ctx.customModal({
    title: '系统信息', subtitle: '供诊断使用；不含任何账号或密钥信息', width: 600, body,
    actions: (close) => [
      ctx.h('button', { class: 'btn ghost', onclick: async () => { await copyText(diag); ctx.toast('已复制诊断信息', 'ok'); } }, '复制诊断信息'),
      ctx.h('button', { class: 'btn', onclick: () => openUrl(si.app.repo) }, '打开 GitHub 仓库'),
      ctx.h('button', { class: 'btn accent', onclick: () => close(null) }, '关闭'),
    ],
  });
}
async function actEvents() {
  let r;
  try { r = await ctx.api('/api/events'); } catch (e) { ctx.toast(e.message, 'err'); return; }
  const rows = r.events.length ? r.events.slice(0, 60).map((ev) => ctx.h('div', { class: 'ev-row' },
    ctx.h('span', { class: 'ev-time mono' }, fmtClock(new Date(ev.at))),
    ctx.h('span', { class: 'ev-kind ev-' + esc(ev.kind || 'info') }, esc(ev.kind || 'info')),
    ctx.h('span', { class: 'ev-text' }, esc(ev.text)),
  )) : [ctx.h('div', { class: 'modal-text' }, '暂无事件记录。')];
  ctx.customModal({
    title: '服务事件', subtitle: '最近 200 条：项目打开 / 任务开始 / 备份等', width: 600,
    body: [ctx.h('div', { class: 'ev-list' }, ...rows)],
    actions: (close) => [ctx.h('button', { class: 'btn ghost', onclick: () => close(null) }, '关闭')],
  });
}

/* ------------------------- 更新检查 / 应用内更新（1.9.0 首发，1.11.0 多源 + 首页横幅） ------------------------- */
let latestRelease = null;
/** 1.11.0：首页更新横幅 & 版本号胶囊同步（首页即可看到新版本并一键更新） */
function renderHomeUpdate(info) {
  const on = !!(info && info.updateAvailable && info.tag);
  const box = document.getElementById('hm-update');
  if (box) {
    box.classList.toggle('hidden', !on);
    const txt = box.querySelector('.hm-upd-txt');
    if (txt && on) txt.textContent = `发现新版本 ${info.tag} · 当前 v${info.current || ctx.state.config?.version || ''}`;
  }
  const tip = document.getElementById('hm-ver-tip');
  if (tip) tip.textContent = on ? '有新版本' : '';
  document.querySelectorAll('.hm-meta-item.hm-ver').forEach((el) => el.classList.toggle('has-upd', on));
}
/** 点击首页横幅 / 版本号 / 状态栏胶囊的统一入口 */
function openUpdateEntry() {
  const cur = latestRelease;
  if (cur && cur.updateAvailable) openUpdateDialog(cur);
  else checkUpdate(true);
}
/** 1.11.0：后台服务版本与界面版本不一致（典型场景：旧版进程残留占着端口）时明确提示 */
let verMismatchWarned = false;
function checkServerVersion(h) {
  const want = ctx.state.config?.version || '';
  if (!h || !h.version || !want || h.version === want || verMismatchWarned) return;
  verMismatchWarned = true;
  ctx.toast(`检测到旧版后台服务 v${h.version} 仍在运行（界面 v${want}），请完全退出后重新打开 Box3 Studio`, 'err');
}
async function checkUpdate(manual) {
  let info = null;
  try { info = await ctx.api('/api/app/update/check' + (manual ? '?force=1' : '')); } catch { info = null; }
  if (!info || (!info.tag && info.error)) {
    if (manual) ctx.toast('检查更新失败：' + ((info && info.error) || '无法访问更新服务'), 'err');
    return;
  }
  latestRelease = info;
  const cur = info.current || ctx.state.config?.version || '';
  const pill = document.getElementById('sb-update');
  if (info.updateAvailable && info.tag) {
    if (pill) {
      pill.classList.remove('hidden');
      pill.textContent = '新版本 ' + info.tag + ' 可用';
      pill.title = info.canInApp ? '点击立即更新 Box3 Studio' : '点击查看新版本';
    }
    renderHomeUpdate(info);
    if (manual) openUpdateDialog(info);
  } else {
    if (pill) pill.classList.add('hidden');
    renderHomeUpdate(info);
    if (manual) ctx.toast(`当前已是最新版本 v${cur}`, 'ok');
  }
}
async function openUpdateDialog(info) {
  const cur = info.current || ctx.state.config?.version || '';
  const inApp = !!info.canInApp && !!info.asset;
  let pollTimer = null, closed = false, busy = false;
  const pct = ctx.h('span', { class: 'upd-pct mono' }, '0%');
  const fill = ctx.h('i', { class: 'upd-fill' });
  const meta = ctx.h('div', { class: 'upd-meta' }, info.asset ? `安装包 ${info.asset.name} · ${fmtBytes(info.asset.size)}` : '没有找到匹配当前系统的安装包');
  const err = ctx.h('div', { class: 'upd-err' });
  const noteLines = String(info.notes || '').split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 60);
  const notes = ctx.h('div', { class: 'upd-notes' }, ...(noteLines.length
    ? noteLines.map((ln) => ctx.h('div', { class: /^#{1,6}\s/.test(ln) ? 'upd-h' : 'upd-p' }, ln.replace(/^#{1,6}\s*/, '').replace(/\*\*/g, '')))
    : [ctx.h('div', { class: 'upd-p' }, '本次更新包含体验改进与问题修复。')]));
  const restartBox = ctx.h('div', { class: 'upd-restart' },
    ctx.h('span', { class: 'upd-spin' }),
    ctx.h('b', null, '正在退出并安装更新…'),
    ctx.h('i', null, 'Box3 Studio 会自动替换旧版本并重新启动，请稍候。'));
  const box = ctx.h('div', { class: 'upd-box' },
    ctx.h('div', { class: 'upd-ver' },
      ctx.h('div', { class: 'upd-v' }, ctx.h('i', null, '当前版本'), ctx.h('b', { class: 'mono' }, 'v' + cur)),
      ctx.h('span', { class: 'upd-arrow' }, '→'),
      ctx.h('div', { class: 'upd-v new' }, ctx.h('i', null, '最新版本'), ctx.h('b', { class: 'mono' }, info.tag || '')),
    ),
    notes,
    inApp
      ? ctx.h('div', { class: 'upd-progress' }, ctx.h('div', { class: 'upd-bar' }, fill), pct)
      : ctx.h('div', { class: 'upd-meta' }, '当前在浏览器 / 开发模式下运行，请前往 Releases 下载桌面安装包（Windows 免装 Node，解压即用）。'),
    meta, err, restartBox,
  );
  let btnLater, btnDl, btnInstall, btnGo, closeFn = null;
  const stopPoll = () => { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } };
  const refreshUI = (s) => {
    if (closed || !s) return;
    pct.textContent = (s.percent || 0) + '%';
    fill.style.width = Math.max(2, s.percent || 0) + '%';
    fill.classList.toggle('done', s.stage === 'downloaded');
    err.textContent = s.error || '';
    err.classList.toggle('on', !!s.error);
    const loading = s.stage === 'downloading';
    meta.classList.toggle('on', loading || s.stage === 'downloaded');
    if (loading) meta.textContent = `正在下载 ${fmtBytes(s.downloaded)} / ${fmtBytes(s.total || 0)} · ${s.percent || 0}%`;
    else if (s.stage === 'downloaded') meta.textContent = '更新包已就绪，点击「立即安装并重启」完成升级';
    else if (s.stage === 'error' && !s.error) err.textContent = '';
    if (!btnDl) return;
    btnDl.style.display = inApp ? '' : 'none';
    btnDl.textContent = s.stage === 'error' ? '重试下载' : '下载更新';
    btnInstall.style.display = 'none';
    btnGo.style.display = inApp ? 'none' : '';
    if (loading) btnDl.style.display = 'none';
    if (s.stage === 'downloaded') { btnDl.style.display = 'none'; btnInstall.style.display = ''; }
  };
  const startPoll = () => {
    stopPoll();
    pollTimer = setInterval(async () => {
      if (closed) { stopPoll(); return; }
      try {
        const s = await ctx.api('/api/app/update/status');
        if (!busy) refreshUI(s);
        if (s.stage !== 'downloading') stopPoll();
      } catch { if (busy) stopPoll(); }
    }, 350);
  };
  btnLater = ctx.h('button', { class: 'btn ghost', onclick: () => { stopPoll(); closeFn?.(null); } }, '稍后');
  btnGo = ctx.h('button', { class: 'btn', onclick: () => openUrl(info.releaseUrl || 'https://github.com/deepseekv5/box3-studio/releases') }, '前往 Releases');
  btnDl = ctx.h('button', { class: 'btn accent', onclick: async () => {
    if (busy) return;
    try {
      err.textContent = ''; err.classList.remove('on');
      const s = await ctx.api('/api/app/update/download', { method: 'POST', body: {} });
      refreshUI(s);
      if (s.stage === 'downloading') startPoll();
    } catch (e) { err.textContent = e.message || String(e); err.classList.add('on'); }
  } }, '下载更新');
  btnInstall = ctx.h('button', { class: 'btn accent', onclick: async () => {
    if (busy) return;
    busy = true; stopPoll();
    btnDl.disabled = true; btnGo.disabled = true; btnInstall.disabled = true;
    try {
      await ctx.api('/api/app/update/install', { method: 'POST', body: {} });
      box.classList.add('restarting');
      btnLater.disabled = true;
    } catch (e) {
      busy = false; btnDl.disabled = false; btnGo.disabled = false; btnInstall.disabled = false;
      err.textContent = ((e && e.message) || String(e)) + '；可点击「前往 Releases」手动下载安装';
      err.classList.add('on');
      btnGo.style.display = '';
    }
  } }, '立即安装并重启');
  btnInstall.style.display = 'none';
  refreshUI({ stage: 'idle', percent: 0 });
  // 若之前已经在下载或已下载好，直接恢复进度
  try {
    const s0 = await ctx.api('/api/app/update/status');
    if (s0 && s0.tag === info.tag && s0.stage !== 'idle') {
      refreshUI(s0);
      if (s0.stage === 'downloading') startPoll();
    }
  } catch { /* ignore */ }
  const ret = await ctx.customModal({
    title: 'Box3 Studio 更新', subtitle: info.name || '发现新版本可用', width: 600, body: box,
    actions: (close) => { closeFn = close; return [btnLater, btnGo, btnDl, btnInstall]; },
  });
  closed = true; stopPoll();
  return ret;
}

/* ------------------------------- 快捷键一览 ------------------------------- */
const SHORTCUTS = [
  ['命令面板', '⌘ / Ctrl + K', '快速跳转、执行动作、搜索代码与文件'],
  ['首页搜索', '⌘ / Ctrl + K（首页）', '直接在弹出的面板里搜索项目'],
  ['快捷键一览', '⌘ / Ctrl + /', '打开本列表'],
  ['输出面板', '⌘ / Ctrl + J', '展开 / 收起底部输出'],
  ['字号缩放', '⌘ / Ctrl + = · - · 0', '放大 / 缩小 / 重置界面缩放'],
  ['切换主题', '⌘ / Ctrl + ⇧ + T', '在 5 套主题间循环'],
  ['全屏', 'F11', '进入 / 退出全屏'],
  ['最近项目', 'Alt + 1…9', '打开第 N 个最近项目'],
  ['新建项目', '⌘ / Ctrl + N', '仅首页'],
  ['打开已有项目', '⌘ / Ctrl + O', '仅首页'],
  ['世界启动器', '⌘ / Ctrl + G', '仅首页'],
  ['3D 搭建旋转视角', '鼠标左键拖拽', '旋转 / 右键平移 / 滚轮缩放'],
  ['关闭弹窗 / 面板', 'Esc', '关闭当前对话框或命令面板'],
];
function openShortcuts() {
  const grid = ctx.h('div', { class: 'ks-grid' },
    ...SHORTCUTS.map(([name, keys, desc]) => ctx.h('div', { class: 'ks-row' },
      ctx.h('b', null, name),
      ctx.h('span', { class: 'ks-keys' }, ...keys.split(' ').map((k) => (k === '/' || k === '+' || k === '=' || k === '0' || k === 'T' || k === 'K' || k === 'J' || k === 'N' || k === 'O' || k === 'G' || k === 'T' ? ctx.h('kbd', null, k) : k.startsWith('⌘') || k === 'F11' || k === 'Alt' || k === 'Esc' || k.startsWith('Ctrl') || k.startsWith('⇧') || k === '1…9' ? ctx.h('kbd', null, k) : ctx.h('span', { class: 'ks-plain' }, k)))),
      ctx.h('span', { class: 'ks-desc' }, desc),
    )),
  );
  ctx.customModal({
    title: '快捷键', subtitle: 'Windows / Linux 用 Ctrl，macOS 用 ⌘', width: 640,
    body: [grid],
    actions: (close) => [ctx.h('button', { class: 'btn accent', onclick: () => close(null) }, '知道了')],
  });
}

/* ------------------------------- 首次使用引导 ------------------------------- */
function showTips() {
  if (prefs.tips) return;
  if (document.getElementById('studio-tips')) return;
  const tips = [
    ['⌘K', '打开命令面板：跳转视图、发布、备份、切换主题，或直接搜索全部项目里的代码'],
    ['⌘J', '展开 / 收起底部输出面板，所有构建与发布日志都在这里'],
    ['⌘/', '查看全部快捷键；⌘⇧T 一键换主题；⌘+ / ⌘- 调界面缩放'],
  ];
  const card = ctx.h('div', { id: 'studio-tips', class: 'tips-card' },
    ctx.h('div', { class: 'tips-head' },
      ctx.h('b', null, '快速上手'),
      ctx.h('button', { class: 'icon-btn', title: '关闭', onclick: () => { prefs.tips = 1; savePrefs(); card.remove(); } }, icon('x', 12)),
    ),
    ...tips.map(([k, t]) => ctx.h('div', { class: 'tips-row' }, ctx.h('kbd', null, k), ctx.h('span', null, t))),
    ctx.h('div', { class: 'tips-foot' },
      ctx.h('button', { class: 'btn sm ghost', onclick: () => { prefs.tips = 1; savePrefs(); card.remove(); openShortcuts(); } }, '全部快捷键'),
      ctx.h('button', { class: 'btn sm accent', onclick: () => { prefs.tips = 1; savePrefs(); card.remove(); openPalette(); } }, '打开命令面板'),
    ),
  );
  document.body.append(card);
}

/* ------------------------------- 命令面板 ------------------------------- */
let palEl = null, palInput = null, palList = null, palItems = [], palActive = 0, palSearchResults = [], palSearchTimer = null, palSearchSeq = 0, palQuery = '';

function buildCommands() {
  const c = [];
  const add = (group, title, sub, kbd, run, extra = {}) => c.push({ group, title, sub, kbd, run, ...extra });
  const st = ctx.state;

  // 导航
  add('导航', '首页 · 项目列表', '回到项目中心', '⌘⇧H', () => ctx.showHome(), { always: true });
  add('导航', '世界 · 启动器', '世界 / 我的发布 / 玩家资料', '⌘G', () => ctx.showWorld());
  if (ctx.showBoxplay) {
    add('导航', 'BoxPlay 中心', '账号体检 / 云端接管 / 项目工具 / 素材库 / CLI 命令', '', () => ctx.showBoxplay('account'), { always: true });
    add('BoxPlay', '接管云端作品…', '输入作品 ID，新建本地工程并 boxplay link 关联', '', () => ctx.showBoxplay('cloud'), { always: true });
    add('BoxPlay', '打开 BoxPlay 素材库', '搜索素材库模型并 assets add 进项目', '', () => ctx.showBoxplay('assets'), { always: true });
    add('BoxPlay', 'BoxPlay CLI 命令参考', '内嵌 CLI 18 个命令与 Studio 对应入口', '', () => ctx.showBoxplay('commands'), { always: true });
    if (st.project) add('BoxPlay', 'BoxPlay 项目工具', 'inspect / check --online / cover / delivery / SDK / dev 选项', '', () => ctx.showBoxplay('tools'));
  }
  if (st.project) {
    const isMapP = isMap();
    const views = [['builder', '搭建'], ['code', '脚本'], ['voxa', isMapP ? '模型（地图模型）' : '模型（Voxa）']];
    if (isMapP) views.push(['audio', '音乐'], ['ui', '界面'], ['weather', '天气']);
    for (const [v, label] of views) add('视图', `切换到「${label}」`, st.project.title || st.project.name, '', () => ctx.showView(v));
    add('运行', '运行 / 预览项目', ctx.state.project?.kind === 'map' ? '以主控玩家进入地图内核' : 'boxplay dev 本地预览', '', () => ctx.openPreviewOrRun());
    if (ctx.state.project?.kind !== 'map') { add('运行', '构建项目', 'npm run build', '', () => ctx.runAction('build')); add('运行', '类型检查', 'tsc / 语法检查', '', () => ctx.runAction('check')); }
    add('运行', '发布到 BoxPlay', '打包并经内嵌 BoxPlay CLI 上传', '', () => ctx.openPublishDialog());
    add('输出', '展开 / 收起输出面板', '查看构建与发布日志', '⌘J', () => ctx.toggleLog(), { always: true });
    add('输出', '复制输出日志', '把当前输出面板文本复制到剪贴板', '', async () => { const t = ctx.getLogText(); if (!t.trim()) return ctx.toast('输出面板是空的'); await copyText(t); ctx.toast('已复制输出日志', 'ok'); }, { always: true });
    add('输出', '下载输出日志', '保存为 .log 文件', '', () => downloadLog(), { always: true });
    add('项目', '项目统计', '文件 / 体积 / 脚本 / 模型 / 体素 统计', '', actStats);
    add('项目', '备份项目', '打包 zip 到 ~/.box3-studio/backups（保留最近 12 份）', '', () => actBackup());
    add('项目', '查看项目备份', '列出与删除已有备份', '', actBackups);
    add('项目', '复制项目', '在同目录生成「副本」', '', actDuplicate);
    add('项目', '重命名项目', '修改项目显示名称', '', actRename);
    add('项目', '在文件夹中显示', '在访达 / 资源管理器中打开项目目录', '', actReveal);
    add('项目', '复制项目路径', st.project.path, '', async () => { await copyText(st.project.path); ctx.toast('已复制项目路径', 'ok'); });
  }
  add('项目', '新建 Box3 项目…', '选择模板并安装依赖', '⌘N', () => ctx.newProject(), { always: true });
  add('项目', '打开已有项目文件夹…', 'Box3 工程或神岛地图文件夹', '⌘O', () => ctx.openFolder(), { always: true });
  add('项目', '导入神岛地图 .zip…', '解析 voxel-sparse.gz 与资源', '', () => ctx.importMapZip(), { always: true });

  // 外观
  for (const t of THEMES) add('外观 · 主题', (prefs.theme === t.id ? '● ' : '○ ') + t.name, '切换编辑器主题', '', () => setTheme(t.id), { keepOpen: false });
  add('外观', (prefs.density === 'compact' ? '✓ ' : '') + '紧凑界面密度', '更小的行高与间距，适合小屏幕', '', () => setDensity(prefs.density === 'compact' ? 'normal' : 'compact'), { keepOpen: true });
  add('外观', (prefs.motion === 'reduce' ? '✓ ' : '') + '减少动画效果', '关闭过渡与脉冲动画', '', () => setMotion(prefs.motion === 'reduce' ? 'full' : 'reduce'), { keepOpen: true });
  add('外观', '界面缩放：放大', `${Math.round(prefs.zoom * 100)}% → +5%`, '⌘+', () => zoomStep(1), { keepOpen: true });
  add('外观', '界面缩放：缩小', `${Math.round(prefs.zoom * 100)}% → -5%`, '⌘-', () => zoomStep(-1), { keepOpen: true });
  add('外观', '界面缩放：重置为 100%', '', '⌘0', () => setZoom(1), { keepOpen: true });
  add('外观', '切换主题（循环）', '在 5 套主题间循环', '⌘⇧T', () => cycleTheme());
  add('外观', '切换全屏', '', 'F11', () => toggleFullscreen());

  // 帮助 / 关于
  add('帮助', '快捷键一览', '查看全部键盘快捷键', '⌘/', () => openShortcuts(), { always: true });
  add('帮助', '系统信息', '运行环境 / 内嵌运行时 / 工作区大小', '', actSystemInfo, { always: true });
  add('帮助', '服务事件', '最近的项目 / 任务 / 备份事件', '', actEvents, { always: true });
  add('帮助', '检查更新', '从 GitHub Releases 检查新版本', '', () => checkUpdate(true), { always: true });
  add('帮助', '打开官网', ctx.state.config?.site || 'https://deepseekv5.github.io/box3-studio/', '', () => openUrl(ctx.state.config?.site || 'https://deepseekv5.github.io/box3-studio/'), { always: true });
  add('帮助', '打开 GitHub 仓库', 'deepseekv5/box3-studio', '', () => openUrl(ctx.state.config?.repo || 'https://github.com/deepseekv5/box3-studio'), { always: true });
  add('帮助', '复制服务地址', `http://127.0.0.1:${location.port || 43610}`, '', async () => { await copyText(`http://127.0.0.1:${location.port || 43610}`); ctx.toast('已复制服务地址', 'ok'); }, { always: true });
  add('帮助', '复制诊断信息', '版本 / 平台 / 运行时 / 工作区', '', async () => {
    const si = await ctx.api('/api/system-info').catch(() => null);
    if (!si) return ctx.toast('读取系统信息失败', 'err');
    await copyText(JSON.stringify({ app: si.app, os: si.os, runtime: si.runtime, paths: si.paths }, null, 2));
    ctx.toast('已复制诊断信息', 'ok');
  }, { always: true });
  add('帮助', '重置所有界面偏好', '主题 / 密度 / 动效 / 缩放 恢复默认', '', () => { prefs = { ...DEFAULTS, tips: 1 }; savePrefs(); applyPrefs(); ctx.toast('已重置界面偏好', 'ok'); });

  // 最近项目
  const projects = (st.config?.projects || []).slice(0, 12);
  projects.forEach((p, i) => {
    add('项目 · 打开', p.title || p.name, (i < 9 ? `Alt+${i + 1} · ` : '') + p.path, i < 9 ? `Alt ${i + 1}` : '', () => ctx.openProject(p.id));
  });

  return c.map((x) => ({ ...x, source: 'cmd' }));
}

function downloadLog() {
  const t = ctx.getLogText() || '';
  const d = new Date();
  const name = `box3-output-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.log`;
  const blob = new Blob([t], { type: 'text/plain;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  ctx.toast('已下载 ' + name, 'ok');
}

function ensurePalette() {
  if (palEl) return;
  palEl = ctx.h('div', { id: 'sp-overlay', class: 'sp-overlay', onmousedown: (e) => { if (e.target === palEl) closePalette(); } },
    ctx.h('div', { class: 'sp-panel', role: 'dialog', 'aria-label': '命令面板' },
      ctx.h('div', { class: 'sp-input-row' },
        icon('search', 15),
        palInput = ctx.h('input', {
          id: 'sp-input', placeholder: '输入命令、项目名，或直接搜索代码与文件…', autocomplete: 'off', spellcheck: 'false',
          oninput: () => { palQuery = palInput.value; scheduleRender(); },
          onkeydown: (e) => {
            if (e.key === 'ArrowDown') { e.preventDefault(); movePal(1); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); movePal(-1); }
            else if (e.key === 'Enter') { e.preventDefault(); runActive(); }
            else if (e.key === 'Escape') { e.preventDefault(); closePalette(); }
            else if (e.key === 'Tab') { e.preventDefault(); movePal(e.shiftKey ? -1 : 1); }
          },
        }),
        ctx.h('kbd', null, 'Esc'),
      ),
      palList = ctx.h('div', { class: 'sp-list', id: 'sp-list' }),
      ctx.h('div', { class: 'sp-foot' },
        ctx.h('span', null, '↑↓ 选择'), ctx.h('span', null, 'Enter 执行'), ctx.h('span', null, '以 > 开头只搜命令'),
        ctx.h('span', { class: 'sp-foot-r' }, 'Box3 Studio · 命令面板'),
      ),
    ),
  );
  document.body.append(palEl);
}

function scoreMatch(q, text) {
  const t = String(text || '').toLowerCase();
  if (!q) return 1;
  if (t.includes(q)) return 100 + (t.startsWith(q) ? 30 : 0) - Math.min(40, t.length - q.length);
  // 模糊：按字符顺序
  let i = 0;
  for (const ch of t) { if (ch === q[i]) i++; if (i >= q.length) return 10; }
  return 0;
}

function visibleItems() {
  const q = palQuery.trim().toLowerCase();
  const cmdsOnly = q.startsWith('>');
  const qq = cmdsOnly ? q.slice(1).trim() : q;
  let cmds = buildCommands();
  if (!qq) cmds = cmds.filter((x) => x.always || !x.group.startsWith('项目 · 打开') ? true : true);
  if (qq) {
    cmds = cmds.map((x) => ({ x, s: Math.max(scoreMatch(qq, x.title), Math.floor(scoreMatch(qq, x.sub) / 3), Math.floor(scoreMatch(qq, x.group) / 4)) }))
      .filter((o) => o.s > 0).sort((a, b) => b.s - a.s).map((o) => o.x);
  }
  if (cmdsOnly) return cmds.map((x) => ({ ...x, group: '命令' }));
  if (!qq) {
    // 空查询：命令（去掉打开项目列表，避免过长） + 最近项目前 4
    return [...cmds.filter((x) => x.group !== '项目 · 打开'), ...cmds.filter((x) => x.group === '项目 · 打开').slice(0, 4), ...palSearchResults];
  }
  return [...cmds.slice(0, 14), ...palSearchResults];
}

function scheduleRender() {
  clearTimeout(palSearchTimer);
  const q = palQuery.trim();
  if (!q || q.startsWith('>')) { palSearchResults = []; renderPalette(); return; }
  palSearchResults = [];
  renderPalette(); // 先即时显示本地命令
  palSearchTimer = setTimeout(async () => {
    const seq = ++palSearchSeq;
    try {
      const r = await ctx.api('/api/search?q=' + encodeURIComponent(q));
      if (seq !== palSearchSeq || palQuery.trim() !== q) return;
      palSearchResults = (r.results || []).slice(0, 40).map((x) => ({
        group: '搜索 · ' + (x.projectTitle || '全局'),
        title: (x.type === 'project' ? '项目：' : x.type === 'file' ? '文件：' : '') + x.title,
        sub: x.sub || '', kbd: '', source: 'search',
        run: async () => {
          closePalette();
          if (x.type === 'project') { await ctx.openProject(x.projectId); return; }
          const rel = String(x.title).replace(/:\d+$/, '');
          await ctx.openCodeAt(x.projectId, rel);
        },
      }));
      renderPalette();
    } catch { /* 搜索失败不影响命令 */ }
  }, 220);
}

function renderPalette() {
  if (!palList) return;
  palItems = visibleItems();
  if (palActive >= palItems.length) palActive = Math.max(0, palItems.length - 1);
  palList.innerHTML = '';
  if (!palItems.length) {
    palList.append(ctx.h('div', { class: 'sp-empty' }, '没有匹配的命令或结果'));
    return;
  }
  let lastGroup = '';
  palItems.forEach((it, i) => {
    if (it.group !== lastGroup) {
      lastGroup = it.group;
      palList.append(ctx.h('div', { class: 'sp-group' }, it.group));
    }
    const row = ctx.h('div', { class: 'sp-item' + (i === palActive ? ' active' : '') + (it.source === 'search' ? ' is-search' : ''), dataset: { idx: String(i) },
      onmousemove: () => { if (palActive !== i) { palActive = i; highlightPal(); } },
      onclick: () => { palActive = i; runActive(); } },
      ctx.h('span', { class: 'sp-item-title' }, it.title),
      it.sub ? ctx.h('span', { class: 'sp-item-sub' }, it.sub) : null,
      it.kbd ? ctx.h('kbd', null, it.kbd) : null,
    );
    palList.append(row);
  });
  const actEl = palList.querySelector('.sp-item.active');
  if (actEl) actEl.scrollIntoView({ block: 'nearest' });
}
function highlightPal() {
  if (!palList) return;
  palList.querySelectorAll('.sp-item').forEach((el) => el.classList.toggle('active', Number(el.dataset.idx) === palActive));
  const actEl = palList.querySelector('.sp-item.active');
  if (actEl) actEl.scrollIntoView({ block: 'nearest' });
}
function movePal(d) {
  if (!palItems.length) return;
  palActive = (palActive + d + palItems.length) % palItems.length;
  highlightPal();
}
function runActive() {
  const it = palItems[palActive];
  if (!it) return;
  if (it.keepOpen) {
    try { it.run(); } catch (e) { ctx.toast(e.message, 'err'); }
    // 刷新界面里勾选标记
    renderPalette();
  } else {
    closePalette();
    try { const r = it.run(); if (r && r.catch) r.catch((e) => ctx.toast(e?.message || String(e), 'err')); }
    catch (e) { ctx.toast(e.message, 'err'); }
  }
}
function openPalette(prefix = '') {
  ensurePalette();
  palEl.classList.add('show');
  palActive = 0;
  palQuery = prefix;
  palInput.value = prefix;
  palSearchResults = [];
  requestAnimationFrame(() => { palInput.focus(); palInput.select(); });
  renderPalette();
  if (prefix.trim() && !prefix.trim().startsWith('>')) scheduleRender();
}
function closePalette() {
  if (!palEl) return;
  palEl.classList.remove('show');
  palSearchTimer && clearTimeout(palSearchTimer);
  palSearchSeq++;
}

/* ------------------------------- 状态栏组件 ------------------------------- */
function initStatusExtras() {
  const sbRight = document.querySelector('#statusbar .sb-right');
  if (!sbRight) return;

  const ver = ctx.h('span', { class: 'sb-item sb-ver', id: 'sb-ver', title: '点击查看系统信息' }, 'v' + (ctx.state.config?.version || ''));
  ver.onclick = () => actSystemInfo();

  const net = ctx.h('span', { class: 'sb-item sb-net', id: 'sb-net', title: '本地服务状态' }, ctx.h('i', { class: 'net-dot' }), ctx.h('span', null, '服务'));
  const clock = ctx.h('span', { class: 'sb-item mono', id: 'sb-clock' }, fmtClock());
  const update = ctx.h('button', { class: 'sb-update hidden', id: 'sb-update', title: '点击更新 Box3 Studio' });
  update.onclick = () => openUpdateEntry();

  sbRight.append(ver, net, update, clock);
  setInterval(() => { clock.textContent = fmtClock(); }, 10000);

  let offlineToastAt = 0;
  const ping = async () => {
    try {
      const h = await ctx.api('/api/health');
      net.classList.remove('bad'); net.classList.add('ok');
      net.title = `本地服务正常 · 版本 v${h.version} · 已运行 ${fmtDur(h.uptime)} · 占用 ${h.rssMB} MB`;
      checkServerVersion(h);
    } catch {
      net.classList.remove('ok'); net.classList.add('bad');
      net.title = '无法连接本地服务';
      if (Date.now() - offlineToastAt > 60000) { offlineToastAt = Date.now(); ctx.toast('本地服务连接中断，请检查服务是否在运行', 'err'); }
    }
  };
  ping();
  setInterval(ping, 25000);
}

/* ------------------------------- 全局错误提示 ------------------------------- */
const recentErrAt = new Map();
function reportErr(raw) {
  const msg = String(raw || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  if (!msg) return;
  (window.__studioErrors = window.__studioErrors || []).push({ at: Date.now(), msg });
  if (window.__studioErrors.length > 50) window.__studioErrors.shift();
  const t = Date.now();
  if (t - (recentErrAt.get(msg) || 0) < 8000) return;
  recentErrAt.set(msg, t);
  if (recentErrAt.size > 40) recentErrAt.clear();
  try { ctx.toast('脚本错误：' + msg, 'err'); } catch { /* ignore */ }
}

/* ------------------------------- 键盘 ------------------------------- */
function isTypingTarget(t) {
  if (!t) return false;
  const tag = (t.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  if (t.isContentEditable) return true;
  if (t.closest && t.closest('.cm-editor')) return true;
  return false;
}
function bindKeys() {
  window.addEventListener('keydown', (e) => {
    const mod = e.metaKey || e.ctrlKey;
    const k = (e.key || '').toLowerCase();
    const palOpen = !!(palEl && palEl.classList.contains('show'));
    const typing = isTypingTarget(e.target);

    // 命令面板
    if (mod && !e.shiftKey && !e.altKey && (e.code === 'KeyK' || k === 'k')) {
      e.preventDefault(); e.stopPropagation();
      if (palOpen) closePalette(); else openPalette();
      return;
    }
    if (palOpen) return; // 面板内按键由输入框处理

    // 快捷键一览
    if (mod && (e.key === '/' || e.code === 'Slash')) { e.preventDefault(); openShortcuts(); return; }
    if (!mod && !typing && e.key === '?') { e.preventDefault(); openShortcuts(); return; }
    // 输出面板
    if (mod && k === 'j') { e.preventDefault(); ctx.toggleLog(); return; }
    // 缩放
    if (mod && (e.key === '=' || e.key === '+')) { e.preventDefault(); zoomStep(1); return; }
    if (mod && e.key === '-') { e.preventDefault(); zoomStep(-1); return; }
    if (mod && e.key === '0') { e.preventDefault(); setZoom(1); return; }
    // 循环主题
    if (mod && e.shiftKey && (e.code === 'KeyT' || k === 't')) { e.preventDefault(); cycleTheme(); return; }
    // 全屏
    if (e.key === 'F11') { e.preventDefault(); toggleFullscreen(); return; }
    // Alt+1…9 打开最近项目
    if (e.altKey && !mod && !e.shiftKey && !typing && /^[1-9]$/.test(e.key)) {
      const list = ctx.state.config?.projects || [];
      const p = list[Number(e.key) - 1];
      if (p) { e.preventDefault(); ctx.openProject(p.id); }
    }
  }, true);
}

/* ------------------------------- 输出面板扩展按钮 ------------------------------- */
function initLogExtras() {
  const head = document.querySelector('#log-panel .log-head');
  if (!head) return;
  const clearBtn = head.querySelector('#log-clear');
  const mkBtn = (svgName, title, fn) => ctx.h('button', { class: 'icon-btn', title, onclick: fn }, icon(svgName, 12));
  const copyBtn = mkBtn('file', '复制输出日志', async () => {
    const t = ctx.getLogText();
    if (!t.trim()) return ctx.toast('输出面板是空的');
    await copyText(t); ctx.toast('已复制输出日志', 'ok');
  });
  const dlBtn = mkBtn('download', '下载输出日志', () => downloadLog());
  if (clearBtn) head.insertBefore(dlBtn, clearBtn), head.insertBefore(copyBtn, dlBtn);
  else head.append(copyBtn, dlBtn);
}

/* ------------------------------- 初始化 ------------------------------- */
export function initStudio(context) {
  ctx = context;
  loadPrefs();
  applyPrefs();
  initStatusExtras();
  initLogExtras();
  bindKeys();

  // 标题同步
  const sbProj = document.getElementById('sb-proj');
  if (sbProj) {
    const sync = () => { const t = sbProj.textContent.trim(); document.title = t ? `${t} — Box3 Studio` : 'Box3 Studio'; };
    new MutationObserver(sync).observe(sbProj, { childList: true, characterData: true, subtree: true });
    sync();
  }
  // 离线/在线
  window.addEventListener('offline', () => ctx.toast('网络已断开（本地编辑不受影响）', 'err'));
  window.addEventListener('online', () => ctx.toast('网络已恢复', 'ok'));
  // 全局错误
  window.addEventListener('error', (e) => { if (e && (e.message || e.error)) reportErr(e.message || (e.error && e.error.message) || '未知错误'); });
  window.addEventListener('unhandledrejection', (e) => {
    const r = e && e.reason;
    const msg = r && r.message ? r.message : String(r || '');
    if (/Failed to fetch|NetworkError|Load failed/i.test(msg)) return;
    reportErr(msg || '未处理的 Promise 错误');
  });
  // 有任务在跑时离开页面提醒
  window.addEventListener('beforeunload', (e) => { if (ctx.state && ctx.state.job) { e.preventDefault(); e.returnValue = ''; } });

  // 首屏提示 & 更新检查（不阻塞）；窗口重新聚焦 / 回到前台时若超过 20 分钟再静默补查
  setTimeout(() => { if (ctx.state.view === 'home' || !ctx.state.view) showTips(); }, 900);
  let lastAutoUpdateCheck = 0;
  const autoUpdateCheck = () => {
    if (Date.now() - lastAutoUpdateCheck < 20 * 60 * 1000) return;
    lastAutoUpdateCheck = Date.now();
    checkUpdate(false).catch(() => {});
  };
  setTimeout(autoUpdateCheck, 2600);
  window.addEventListener('focus', autoUpdateCheck);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) autoUpdateCheck(); });

  window.__box3Studio = {
    openPalette, closePalette, openShortcuts, setTheme, cycleTheme, setZoom, zoomStep, setDensity, setMotion,
    checkUpdate, openUpdateDialog, openUpdateEntry, get latestRelease() { return latestRelease; },
    actSystemInfo, actEvents, actStats, actBackups, downloadLog, themes: THEMES,
    get prefs() { return { ...prefs }; },
  };
}