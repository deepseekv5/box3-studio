// Box3 Studio 主入口：项目中心、视图切换、命令任务、输出面板、预览
import { api, h, clear, toast, confirmModal, fmtTime, clockNow, customModal } from './api.js';
import { icon, iconHTML } from './icons.js';
import { builder } from './builder.js';
import { codeView } from './code.js';
import { voxaView } from './voxa.js';
import { audioView, uiView, weatherView, mapModelsView } from './map-panels.js';
import { runtimeView } from './runtime.js';
import { worldView } from './world.js';
import { boxplayView } from './boxplay.js';
import { initStudio } from './studio.js';

const state = {
  config: null,
  project: null,       // 摘要 {id, name, title, path}
  projectData: null,   // 完整数据 {project, tree, scenes, voxa}
  view: 'home',
  job: null,           // {id, action}
  jobPoll: null,
  logJobId: null,
  logRendered: 0,
  previewJobId: null,
  logCollapsed: true,
  homeFilter: '',
};

const $ = (id) => document.getElementById(id);
const VIEW_LABEL = { home: '项目', world: '世界', builder: '方块搭建', code: '脚本', voxa: '模型', audio: '音乐', ui: '界面', weather: '天气' };
const ALL_VIEWS = ['builder', 'code', 'voxa', 'mapmodels', 'audio', 'ui', 'weather'];
const isBox3Import = () => !!state.project?.map?.box3Import;
// 1.12.0：神岛地图与 Box3 导入工程（.boxproject / zip）都算地图类：顶栏统一给「预览」+「运行」
const isMapProject = () => state.project?.kind === 'map' || isBox3Import();
// 地图资源面板（音乐 / 界面 / 天气 / 模型 + 搭建器）：神岛地图导出包 或 Box3 导入工程（.boxproject）
const hasMapPanels = () => state.project?.kind === 'map' || isBox3Import();

const callbacks = {
  onScenesChanged: (scenes) => { if (state.projectData) state.projectData.scenes = scenes; },
  appendLog: (lines) => appendLogLines(lines),
  openLog: () => setLogCollapsed(false),
  runAction: (action, extra) => runAction(action, extra),
};

init();

async function init() {
  bindTopbar();
  try {
    state.config = await api('/api/config');
  } catch (e) {
    document.body.innerHTML = `<div style="padding:40px;color:#ff8d95;font-family:sans-serif">无法连接 Box3 Studio 服务：${e.message}</div>`;
    return;
  }
  setLogCollapsed(true);
  updateStatusBar();
  await showHome();
  initStudio({
    state, api, h, clear, icon, toast, customModal, confirmModal, promptModal,
    showHome, showWorld, showView, openProject, openCodeAt, showBoxplay,
    openPublishDialog: () => openPublishDialog(),
    openPreviewOrRun: () => $('btn-preview')?.click(),
    runAction: (action, extra) => runAction(action, extra),
    newProject: () => newProjectDialog(),
    openFolder: () => pickAndOpenFolder(),
    importMapZip: () => pickAndImportMapZip(),
    toggleLog: () => setLogCollapsed(!state.logCollapsed),
    getLogText: () => ($('log-body')?.innerText || ''),
    refreshConfig: () => refreshConfig(),
  });
}

/** 命令面板搜索命中代码行时：打开项目并定位文件 */
async function openCodeAt(projectId, relPath) {
  if (!state.project || state.project.id !== projectId) await openProject(projectId);
  if (!state.project || state.project.id !== projectId || !relPath) return;
  showView('code');
  try { await codeView.openFile(relPath); } catch (e) { toast('打开文件失败：' + e.message, 'err'); }
}

/* ---------------------------------- 顶栏 ---------------------------------- */

function bindTopbar() {
  $('brand-btn').onclick = () => goHome();
  $('proj-chip').onclick = () => goHome();
  document.querySelectorAll('.vtab').forEach((b) => { b.onclick = () => showView(b.dataset.view); });
  $('btn-world').onclick = () => showWorld();
  if ($('btn-boxplay')) $('btn-boxplay').onclick = () => showBoxplay();
  $('btn-build').onclick = () => runAction('build');
  $('btn-preview').onclick = () => {
    if (!state.project) return;
    if (isMapProject()) { runtimeView.enter('preview'); return; }
    runAction('dev');
  };
  // 1.12.0：运行 —— 神岛地图进内核（主控玩家）；BoxProject 启动 BoxPlay 运行环境直接玩
  if ($('btn-play')) $('btn-play').onclick = () => {
    if (!state.project) return;
    if (state.project.kind === 'map') { runtimeView.enter('play'); return; }
    if (isBox3Import()) { runAction('dev'); return; }
    runAction('dev');
  };
  $('btn-publish').onclick = async () => {
    if (!state.project) return;
    openPublishDialog();
  };
  $('log-toggle').onclick = () => setLogCollapsed(!state.logCollapsed);
  $('log-clear').onclick = () => { $('log-body').innerHTML = ''; state.logRendered = 0; state.logJobId = null; };
  $('log-stop').onclick = async () => {
    if (!state.job) return;
    try { await api(`/api/jobs/${state.job.id}/stop`, { method: 'POST', body: {} }); toast('已发送停止信号'); } catch (e) { toast(e.message, 'err'); }
  };
  $('preview-close').onclick = () => closePreview();
  $('preview-refresh').onclick = () => { const f = $('preview-frame'); const u = new URL(f.src); u.searchParams.set('_r', Date.now()); f.src = u.toString(); $('preview-loading').classList.remove('hidden'); };
  $('preview-browser').onclick = () => api('/api/open-url', { method: 'POST', body: { url: $('preview-url').textContent } }).catch(() => {});
  $('preview-frame').addEventListener('load', () => { $('preview-loading').classList.add('hidden'); });
  window.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && state.view === 'home') {
      const k = e.key.toLowerCase();
      if (k === 'n') { e.preventDefault(); newProjectDialog(); }
      else if (k === 'o') { e.preventDefault(); pickAndOpenFolder(); }
      else if (k === 'g') { e.preventDefault(); showWorld(); }
    }
  });
}
function fsHasDist() { return !!(state.projectData?.tree || []).find((n) => n.name === 'dist' && n.dir); }

function setLogCollapsed(collapsed) {
  state.logCollapsed = collapsed;
  $('log-panel').classList.toggle('collapsed', collapsed);
  if (!collapsed) requestAnimationFrame(() => { const b = $('log-body'); b.scrollTop = b.scrollHeight; });
}
function setJobStatus(text, cls) {
  const el = $('job-status');
  if (!text) { el.innerHTML = ''; el.className = ''; return; }
  el.className = cls || '';
  el.innerHTML = (cls === 'run' ? '<span class="spin"></span>' : '') + `<span>${escapeHtml(text)}</span>`;
}
function escapeHtml(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

function appendLogLines(lines) {
  const body = $('log-body');
  const stick = body.scrollHeight - body.scrollTop - body.clientHeight < 40;
  for (const line of lines) {
    const div = document.createElement('div');
    if (line.startsWith('$ ')) div.className = 'cmd';
    else if (/error|失败|Error|✗/i.test(line)) div.className = 'err';
    div.textContent = line;
    body.append(div);
  }
  if (stick) body.scrollTop = body.scrollHeight;
}

/* --------------------------------- 状态栏 --------------------------------- */

function updateStatusBar() {
  const cfg = state.config || {};
  const dot = $('sb-dot'), st = $('sb-state');
  if (state.job) {
    dot.className = 'sb-dot busy';
    st.textContent = actionLabel(state.job.action) + ' 运行中…';
  } else {
    dot.className = 'sb-dot';
    st.textContent = '就绪';
  }
  $('sb-proj').textContent = state.project ? `${state.project.title || state.project.name} — ${VIEW_LABEL[state.view] || ''}` : '';
  const bpOk = !!(cfg.boxplay && cfg.boxplay.exists);
  $('sb-boxplay').innerHTML = `${iconHTML(bpOk ? 'check' : 'alert', 11)}<span class="${bpOk ? 'ok' : 'warn'}">boxplay CLI</span>`;
  $('sb-node').innerHTML = `${iconHTML('check', 11)}<span class="ok">Node.js</span>`;
  $('sb-port').textContent = `127.0.0.1:${location.port || 43610}`;
}

/* ---------------------------------- 首页 ---------------------------------- */

async function refreshConfig() {
  try { state.config = await api('/api/config'); } catch { /* ignore */ }
}

async function showHome() {
  if (state.view !== 'home') { builder.hide(); voxaView.hide(); weatherView.hide(); mapModelsView.hide(); audioView.hide(); }
  runtimeView.exit(true); runtimeView.reset();
  state.view = 'home';
  state.project = null; state.projectData = null;
  $('proj-chip').classList.add('hidden');
  $('view-tabs').classList.add('hidden');
  $('top-actions').classList.add('hidden');
  for (const v of ALL_VIEWS) $('view-' + v).classList.add('hidden');
  $('view-world').classList.add('hidden');
  $('view-boxplay').classList.add('hidden');
  $('view-home').classList.remove('hidden');
  await refreshConfig();
  updateStatusBar();
  renderHome();
}

/* ------------------------------ 世界 · 启动器 ------------------------------ */
function showWorld(tab) {
  if (state.view === 'builder' && builder.isVisible()) builder.flush && builder.flush();
  if (state.view === 'builder') builder.hide();
  runtimeView.exit(true);
  state.view = 'world';
  $('view-home').classList.add('hidden');
  for (const v of ALL_VIEWS) $('view-' + v).classList.add('hidden');
  $('view-boxplay').classList.add('hidden');
  $('view-world').classList.remove('hidden');
  $('view-tabs').classList.add('hidden');
  $('top-actions').classList.add('hidden');
  $('proj-chip').classList.add('hidden');
  updateStatusBar();
  worldView.mount({
    goHome: () => goHome(),
    openProject: (id) => openProject(id),
    importZip: () => pickAndImportMapZip(),
    openFolder: () => pickAndOpenFolder(),
  });
  worldView.show(tab || worldView.tab || 'worlds');
}

/* ------------------------------ BoxPlay 中心 ------------------------------ */
function boxplayCtx() {
  return {
    state,
    goHome: () => goHome(),
    exitBoxplay: () => exitBoxplay(),
    openProject: (id) => openProject(id),
    showWorld: (tab) => showWorld(tab),
    runAction: (action, extra) => runAction(action, extra, true),
    openPublishDialog: () => openPublishDialog(),
    refreshConfig: () => refreshConfig(),
  };
}
function showBoxplay(tab) {
  if (state.view === 'builder' && builder.isVisible()) builder.flush && builder.flush();
  if (state.view === 'builder') builder.hide();
  if (state.view === 'voxa') { if (hasMapPanels()) mapModelsView.hide(); else voxaView.hide(); }
  if (state.view === 'audio') audioView.hide();
  if (state.view === 'ui') uiView.hide();
  if (state.view === 'weather') weatherView.hide();
  runtimeView.exit(true);
  state.view = 'boxplay';
  $('view-home').classList.add('hidden');
  $('view-world').classList.add('hidden');
  for (const v of ALL_VIEWS) $('view-' + v).classList.add('hidden');
  $('view-boxplay').classList.remove('hidden');
  $('view-tabs').classList.add('hidden');
  $('top-actions').classList.add('hidden');
  $('proj-chip').classList.add('hidden');
  updateStatusBar();
  boxplayView.mount(boxplayCtx());
  boxplayView.show(tab || boxplayView.tab || 'account');
}
function exitBoxplay() {
  if (state.project) {
    $('proj-chip').classList.remove('hidden');
    $('view-tabs').classList.remove('hidden');
    $('top-actions').classList.remove('hidden');
    state.view = 'boxplay';
    showView('builder');
  } else goHome();
}

function goHome() {
  if (state.view === 'builder' && builder.isVisible()) builder.flush && builder.flush();
  showHome();
}

async function newProjectDialog() {
  let templates = [];
  try { templates = (await api('/api/templates')).templates || []; } catch { /* 走默认 */ }
  if (!templates.length) templates = [{ id: 'box3-starter', title: 'React + TypeScript（默认）', desc: 'React 19 + Vite + TypeScript，带示例场景与完整方块清单', tags: [] }];
  let tplChoice = templates[0].id;
  const nameIn = h('input', { class: 'input', placeholder: '例如：我的方块小镇', autocomplete: 'off' });
  const dirIn = h('input', { class: 'input', value: state.config?.workspace || '', autocomplete: 'off' });
  const errEl = h('div', { class: 'err-line' }, '');
  const tplDesc = h('div', { class: 'hint' }, templates[0].desc || '');
  const tplGrid = h('div', { class: 'tpl-grid' },
    ...templates.map((t) => {
      const card = h('button', { class: 'tpl-card' + (t.id === templates[0].id ? ' active' : ''), type: 'button', onclick: () => {
        tplChoice = t.id;
        tplGrid.querySelectorAll('.tpl-card').forEach((el) => el.classList.toggle('active', el === card));
        tplDesc.textContent = t.desc || '';
      } },
        h('b', null, t.title),
        h('span', null, (t.tags || []).map((x) => '#' + x).join(' ')),
      );
      return card;
    }),
  );
  let createBtn = null;
  const submit = async (close) => {
    const name = nameIn.value.trim();
    if (!name) { errEl.textContent = '请填写项目名称'; nameIn.focus(); return; }
    createBtn.disabled = true; createBtn.textContent = '正在创建…';
    try {
      const res = await api('/api/projects/create', { method: 'POST', body: { name, parentDir: dirIn.value.trim() || undefined, template: tplChoice } });
      close(true);
      toast('项目已创建，正在安装依赖…', 'ok');
      setLogCollapsed(false);
      const job = await pollJob(res.jobId, 'create');
      if (job && job.status === 'error') { toast('依赖安装出错，请查看输出面板', 'err'); return; }
      await openProject(res.project.id);
    } catch (e) {
      errEl.textContent = e.message;
      createBtn.disabled = false; createBtn.textContent = '创建项目';
    }
  };
  customModal({
    title: '新建 Box3 项目',
    subtitle: '选模板 → 生成工程 → 内嵌 boxplay sdk box3 与 npm install 自动装依赖',
    width: 500,
    body: [
      h('div', { class: 'field' }, h('label', null, '项目模板'), tplGrid, tplDesc),
      h('div', { class: 'field' }, h('label', null, '项目名称'), nameIn),
      h('div', { class: 'field' }, h('label', null, '保存位置'),
        h('div', { class: 'input-row' },
          dirIn,
          h('button', { class: 'btn', onclick: async () => {
            try { const r = await api('/api/dialog/pick-folder', { method: 'POST', body: { prompt: '选择项目保存位置' } }); if (r.path) dirIn.value = r.path; } catch { /* ignore */ }
          } }, '选择…'),
        ),
      ),
      errEl,
    ],
    onMount: () => { nameIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') createBtn?.click(); }); },
    actions: (close) => [
      h('button', { class: 'btn ghost', onclick: () => close(null) }, '取消'),
      (createBtn = h('button', { class: 'btn accent', onclick: () => submit(close) }, '创建项目')),
    ],
  });
}

async function pickAndOpenFolder() {
  try {
    const r = await api('/api/dialog/pick-folder', { method: 'POST', body: { prompt: '选择 Box3 项目文件夹，或神岛地图导出包文件夹' } });
    if (r.path) await openPath(r.path);
  } catch { /* 用户取消 */ }
}

async function pickAndImportMapZip() {
  try {
    const r = await api('/api/dialog/pick-file', { method: 'POST', body: { prompt: '选择神岛地图导出包 (.zip)', exts: ['zip'] } });
    if (!r.path) return;
    await importMapFrom(r.path);
  } catch { /* 用户取消 */ }
}

async function importMapFrom(p) {
  try {
    toast('正在导入神岛地图导出包…');
    const res = await api('/api/projects/import-map', { method: 'POST', body: { path: p } });
    const pm = res.project;
    toast(`已导入「${pm.title}」· ${(pm.map?.voxels || 0).toLocaleString()} 体素`, 'ok');
    await refreshConfig();
    if (state.view === 'world') { await worldView.show('worlds'); return; }
    if (state.view === 'home') renderHome();
    await openProject(pm.id);
  } catch (e) { toast('导入失败：' + e.message, 'err'); }
}

async function openPath(p) {
  try {
    const res = await api('/api/projects/open', { method: 'POST', body: { path: p } });
    await openProject(res.project.id);
  } catch (e) { toast('打开失败：' + e.message, 'err'); }
}

const HM_MARK = '<svg viewBox="0 0 64 64" aria-hidden="true"><defs><linearGradient id="hmg" x1="8" y1="4" x2="58" y2="60" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#ffe1a1"/><stop offset=".55" stop-color="#e0a94e"/><stop offset="1" stop-color="#a86f1d"/></linearGradient></defs><path d="M32 4.5 55.5 17v30L32 59.5 8.5 47V17z" fill="rgba(224,169,78,.06)" stroke="url(#hmg)" stroke-width="2.2"/><path d="M32 15 45.7 22.4v14.8L32 44.6 18.3 37.2V22.4z" fill="none" stroke="rgba(255,217,138,.38)" stroke-width="1.4"/><path d="M32 22.3 39.6 26.4v8.2L32 38.7l-7.6-4.1v-8.2z" fill="url(#hmg)"/></svg>';

function renderHome() {
  const root = $('view-home');
  clear(root);
  const cfg = state.config || { projects: [] };
  const env = [
    { label: 'boxplay CLI', ok: !!cfg.boxplay?.exists },
    { label: 'Node.js', ok: !!cfg.node },
  ];
  const page = h('div', { class: 'hm' },
    // 1.11.0：发现新版本时首页顶部直接给出横幅入口，不必先打开项目看状态栏
    h('div', { class: 'hm-update hidden', id: 'hm-update', role: 'status' },
      h('span', { class: 'hm-upd-dot' }),
      h('span', { class: 'hm-upd-txt' }, '发现新版本'),
      h('button', { class: 'hm-upd-btn', onclick: () => window.__box3Studio?.openUpdateEntry?.() }, '立即更新'),
      h('button', { class: 'hm-upd-later', title: '暂时收起', onclick: () => document.getElementById('hm-update')?.classList.add('hidden') }, '稍后'),
    ),
    h('header', { class: 'hm-hero' },
      h('div', { class: 'hm-hero-main' },
        h('div', { class: 'hm-mark', html: HM_MARK }),
        h('div', { class: 'hm-title-block' },
          h('div', { class: 'hm-kicker' }, h('i'), 'BOX3 STUDIO · 本地工作台'),
          h('h1', null, '项目'),
          h('p', { class: 'hm-tag' }, '体素地图 · 场景模型 · 脚本与运行 —— 打开一张图，直接接着做。'),
        ),
      ),
      h('div', { class: 'hm-hero-side' },
        h('div', { class: 'hm-search' },
          icon('search', 14),
          h('input', {
            id: 'hm-search-input', placeholder: '搜索项目名称或路径…', value: state.homeFilter, autocomplete: 'off', spellcheck: 'false',
            oninput: (e) => { state.homeFilter = e.target.value; renderProjectList(); },
          }),
          h('kbd', null, '⌘K'),
        ),
        h('div', { class: 'hm-meta' },
          ...env.map((e) => h('span', { class: 'hm-meta-item' + (e.ok ? '' : ' warn') },
            h('i', { class: 'hm-pip' }), e.label, h('b', null, e.ok ? '就绪' : '未找到'))),
          h('span', { class: 'hm-meta-item' }, h('i', { class: 'hm-pip info' }), '本地服务', h('b', { class: 'mono' }, '127.0.0.1:' + (location.port || 43610))),
          h('button', { class: 'hm-meta-item hm-ver', title: '点击检查更新', onclick: () => window.__box3Studio?.openUpdateEntry?.() },
            h('i', { class: 'hm-pip info' }), 'Box3 Studio', h('b', { class: 'mono' }, 'v' + (cfg.version || '')),
            h('span', { class: 'hm-ver-tip', id: 'hm-ver-tip' })),
        ),
      ),
    ),

    h('section', { class: 'hm-actions' },
      h('button', { class: 'hm-act primary', onclick: () => newProjectDialog() },
        h('span', { class: 'hm-act-ico' }, icon('plus', 17)),
        h('span', { class: 'hm-act-txt' }, h('b', null, '新建 Box3 项目'), h('small', null, 'Vite + React + @boxplay/box3 模板')),
        h('kbd', null, '⌘N'),
        h('span', { class: 'hm-act-go' }, icon('chevron-right', 13)),
      ),
      h('button', { class: 'hm-act', onclick: () => pickAndOpenFolder() },
        h('span', { class: 'hm-act-ico' }, icon('folder-open', 17)),
        h('span', { class: 'hm-act-txt' }, h('b', null, '打开已有项目'), h('small', null, 'Box3 工程文件夹 / 神岛地图文件夹')),
        h('kbd', null, '⌘O'),
        h('span', { class: 'hm-act-go' }, icon('chevron-right', 13)),
      ),
      h('button', { class: 'hm-act', onclick: () => pickAndImportMapZip() },
        h('span', { class: 'hm-act-ico' }, icon('upload', 17)),
        h('span', { class: 'hm-act-txt' }, h('b', null, '导入神岛地图'), h('small', null, '神岛 / DAO3 导出包 .zip，自动解析 voxel-sparse.gz')),
        h('span', { class: 'hm-act-go' }, icon('chevron-right', 13)),
      ),
      h('button', { class: 'hm-act', onclick: () => showBoxplay('cloud') },
        h('span', { class: 'hm-act-ico' }, icon('cloud', 17)),
        h('span', { class: 'hm-act-txt' }, h('b', null, '接管云端作品'), h('small', null, 'BoxPlay 中心：云端接管 · 体检 · 素材库 · 封面 · CI 交付')),
        h('span', { class: 'hm-act-go' }, icon('chevron-right', 13)),
      ),
    ),

    h('section', { class: 'hm-recent' },
      h('div', { class: 'hm-sec-head' },
        h('div', { class: 'hm-sec-title' }, h('span', null, '最近项目'), h('span', { class: 'hm-count', id: 'proj-count' }, String((cfg.projects || []).length))),
        h('div', { class: 'hm-ws', title: cfg.workspace || '' }, icon('folder', 12), h('span', { class: 'mono' }, cfg.workspace || '')),
      ),
      h('div', { id: 'home-proj-list' }),
    ),
  );
  root.append(page);
  renderProjectList();
}

function renderProjectList() {
  const host = $('home-proj-list');
  if (!host) return;
  clear(host);
  const cfg = state.config || { projects: [] };
  const q = state.homeFilter.trim().toLowerCase();
  const projects = (cfg.projects || []).filter((p) => !q || (p.title || p.name).toLowerCase().includes(q) || p.path.toLowerCase().includes(q));
  if (!projects.length) {
    host.append(h('div', { class: 'hm-empty' },
      h('div', { class: 'hm-empty-ico' }, icon('cube', 24)),
      h('b', null, q ? '没有匹配的项目' : '还没有项目'),
      h('span', null, q ? '换个关键词试试，或清空搜索框' : '从上方「新建 Box3 项目」或「导入神岛地图」开始'),
    ));
    return;
  }
  const list = h('div', { class: 'hm-list' });
  let idx = 0;
  for (const p of projects) {
    idx++;
    const isMap = p.kind === 'map' || !!p.map?.box3Import;
    const stats = isMap
      ? [
          { n: (p.map?.voxels || 0).toLocaleString(), l: '体素' },
          { n: String(p.map?.distinct || 0), l: '种方块' },
          ...(Array.isArray(p.map?.shape) && p.map.shape.length === 3 ? [{ n: p.map.shape.join('×'), l: '尺寸', wide: true }] : []),
        ]
      : [
          { n: p.isBox3 ? 'Box3' : '文件夹', l: '类型' },
          { n: p.hasNodeModules ? '已安装' : '未安装', l: '依赖', warn: !p.hasNodeModules },
        ];
    list.append(h('div', { class: 'hm-row' + (isMap ? ' is-map' : ' is-box3'), onclick: () => openProject(p.id) },
      h('span', { class: 'hm-row-no mono' }, String(idx).padStart(2, '0')),
      h('span', { class: 'hm-row-ico' }, icon(isMap ? 'layers' : 'code', 18)),
      h('div', { class: 'hm-row-main' },
        h('div', { class: 'hm-row-title' },
          h('b', null, p.title || p.name),
          h('span', { class: 'hm-kind' }, p.kind === 'map' ? '神岛地图' : p.map?.box3Import ? 'Box3 地图工程' : (p.isBox3 ? 'Box3 工程' : '文件夹')),
        ),
        h('div', { class: 'hm-row-path mono', title: p.path }, p.path),
      ),
      h('div', { class: 'hm-row-stats' }, stats.map((st) => h('span', { class: 'hm-stat' + (st.warn ? ' warn' : '') + (st.wide ? ' wide' : '') },
        h('b', { class: 'mono' }, st.n), h('i', null, st.l)))),
      h('div', { class: 'hm-row-time mono' }, p.lastOpenedAt ? fmtTime(p.lastOpenedAt) : '—'),
      h('div', { class: 'hm-row-acts' },
        h('button', { class: 'hm-icon-btn', title: '从列表移除（不删除磁盘文件）', onclick: async (e) => {
          e.stopPropagation();
          const ok = await confirmModal('从列表移除', `只把「${p.title || p.name}」从最近项目列表移除，不会删除磁盘上的文件。`, '移除');
          if (!ok) return;
          await api(`/api/projects/${p.id}/close`, { method: 'POST', body: {} });
          await refreshConfig(); renderHome();
        } }, icon('x', 13)),
        h('span', { class: 'hm-open' }, '打开', icon('chevron-right', 13)),
      ),
    ));
  }
  host.append(list);
}

/* -------------------------------- 打开项目 -------------------------------- */


/* ---------------------------- 打开地图：加载动画 ---------------------------- */
let _obEl = null;
function _obEnsure() {
  if (_obEl && document.body.contains(_obEl)) return _obEl;
  _obEl = document.createElement('div');
  _obEl.id = 'openBoot';
  _obEl.innerHTML = `
    <div class="ob-vignette"></div>
    <div class="ob-core">
      <div class="ob-mark">
        <svg viewBox="0 0 64 64" aria-hidden="true">
          <defs><linearGradient id="obg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffd98a"/><stop offset="1" stop-color="#c9861f"/></linearGradient></defs>
          <path d="M32 4 56 17v30L32 60 8 47V17z" fill="none" stroke="url(#obg)" stroke-width="2.4"/>
          <path d="M32 15 46 22.6v14.8L32 45 18 37.4V22.6z" fill="none" stroke="rgba(255,217,138,.55)" stroke-width="1.6"/>
          <path d="M32 22 40 26.3v8.4L32 39 24 34.7v-8.4z" fill="url(#obg)" opacity=".92"/>
        </svg>
        <i class="ob-ring"></i><i class="ob-ring r2"></i>
      </div>
      <div class="ob-brand">BOX3 STUDIO</div>
      <div class="ob-title" id="obTitle">正在打开项目</div>
      <div class="ob-stage" id="obStage">正在准备…</div>
      <div class="ob-rail"><div class="ob-bar"><i id="obBar"></i></div><span class="ob-pct" id="obPct">0%</span></div>
    </div>`;
  document.body.appendChild(_obEl);
  return _obEl;
}
let _obPct = 0;
function openBootShow() {
  _obPct = 0;
  const el = _obEnsure();
  el.classList.remove('gone'); el.style.display = '';
  const b = el.querySelector('#obBar'); if (b) b.style.width = '0%';
  const n = el.querySelector('#obPct'); if (n) n.textContent = '0%';
  return el;
}
function openBootStage(pct, text) {
  if (!_obEl) return;
  _obPct = Math.max(_obPct, Math.min(100, pct));
  const b = _obEl.querySelector('#obBar'); if (b) b.style.width = _obPct + '%';
  const n = _obEl.querySelector('#obPct'); if (n) n.textContent = Math.round(_obPct) + '%';
  const s = _obEl.querySelector('#obStage'); if (s && text) s.textContent = text;
}
function openBootTitle(t) { const el = _obEl && _obEl.querySelector('#obTitle'); if (el) el.textContent = t || ''; }
function openBootHide() {
  if (!_obEl) return;
  openBootStage(100, '进入编辑器');
  const el = _obEl;
  setTimeout(() => { el.classList.add('gone'); setTimeout(() => { el.style.display = 'none'; }, 500); }, 260);
}

async function openProject(id) {
  openBootShow();
  openBootStage(6, '正在读取项目信息…');
  try {
    const data = await api(`/api/projects/${id}`);
    state.project = data.project;
    state.projectData = data;
    const mapKind = data.project.kind === 'map';
    const box3Import = !!data.project.map?.box3Import;
    const mapRes = mapKind || box3Import;
    openBootTitle(data.project.title || data.project.name || (mapRes ? '地图' : '项目'));
    openBootStage(24, mapRes ? '正在载入地图工程…' : '正在装配编辑器…');
    $('view-home').classList.add('hidden');
    $('view-world').classList.add('hidden');
    $('view-tabs').classList.remove('hidden');
    // 顶栏动作：地图 / BoxProject = 预览 + 运行 + 发布；普通 Box3 工程 = 构建 + 预览 + 发布
    $('top-actions').classList.remove('hidden');
    $('top-actions').classList.toggle('is-map', mapRes);
    $('btn-build').classList.toggle('hidden', mapRes);
    // 预览：编辑器内快速预览（3D 地形 / 模型 / 界面 / 音乐 / 天气，Esc 退出），地图类始终可见
    $('btn-preview').className = 'btn top-act ' + (mapRes ? 'ghost' : 'accent');
    $('btn-preview-txt').textContent = '预览';
    $('btn-preview').title = mapKind ? '编辑器内快速预览地图：3D 地形 / 模型 / 界面 / 音乐 / 天气（Esc 退出）'
      : box3Import ? '编辑器内快速预览 Box3 地图：3D 地形 / 界面 / 音乐 / 天气（Esc 退出）'
      : 'boxplay dev dist 本地预览';
    $('btn-preview-use').setAttribute('href', '#i-eye');
    // 运行：神岛地图走内核主控玩家；BoxProject 启动 BoxPlay 运行环境直接开玩
    $('btn-play').classList.toggle('hidden', !mapRes);
    $('btn-play-txt').textContent = mapKind ? '运行' : '运行游戏';
    $('btn-play').title = mapKind ? '以主控玩家进入地图内核运行（脚本 / 界面 / 音乐 / 天气全生效）' : '启动 BoxPlay 运行环境，直接运行这个 BoxProject 游戏';
    $('btn-publish-txt').textContent = '发布';
    $('btn-publish').title = mapKind ? '把地图（内核 / 体素 / 模型 / 音乐 / 界面 / 天气）打包经内嵌 BoxPlay CLI 上传发布到 BoxPlay' : 'boxplay upload dist 发布到 BoxPlay';
    $('btn-publish-use').setAttribute('href', mapKind ? '#i-send' : '#i-upload');
    document.querySelectorAll('.vtab.map-only').forEach((b) => b.classList.toggle('hidden', !mapRes));
    const chip = $('proj-chip');
    chip.classList.remove('hidden');
    clear(chip);
    chip.title = data.project.path;
    chip.append(icon('cube', 13), h('span', { class: 'pj-name' }, data.project.title || data.project.name), h('span', { class: 'pj-path' }, data.project.path), icon('chevron-down', 11));
    await builder.mount(data, callbacks);
    openBootStage(48, '正在挂载代码与面板…');
    await codeView.mount(data);
    if (mapRes) {
      openBootStage(68, '正在载入地图资源…');
      await Promise.all([mapModelsView.mount(data), audioView.mount(data), uiView.mount(data), weatherView.mount(data)]);
      runtimeView.reset();
      // 1.12.0：地图与 BoxProject 都准备运行时（编辑器内预览用：界面 / 音乐 / 天气 / 模型）
      openBootStage(88, '正在准备运行资源…');
      runtimeView.prepare(data, builder.runtime()).catch((e) => console.warn('[runtime] prepare', e));
    } else {
      runtimeView.reset();
      await voxaView.mount(data, callbacks);
    }
    openBootStage(100, '进入编辑器');
    showView('builder');
    if (!data.hasNodeModules && !mapKind) toast('该项目还没有安装依赖，构建前请先安装依赖', 'err');
    openBootHide();
  } catch (e) {
    console.error('[openProject]', e && e.stack || e);
    openBootHide();
    toast('打开项目失败：' + e.message, 'err');
  }
}

function showView(view) {
  if (!state.project) return;
  const prev = state.view;
  if (prev === view) return;
  if (prev === 'builder' && builder.isVisible()) builder.flush && builder.flush();
  if (prev === 'builder') builder.hide();
  if (prev === 'voxa') { if (hasMapPanels()) mapModelsView.hide(); else voxaView.hide(); }
  if (prev === 'audio') audioView.hide();
  if (prev === 'ui') uiView.hide();
  if (prev === 'weather') weatherView.hide();
  state.view = view;
  $('view-world').classList.add('hidden');
  $('view-boxplay').classList.add('hidden');
  $('view-home').classList.add('hidden');
  document.querySelectorAll('.vtab').forEach((b) => b.classList.toggle('active', b.dataset.view === view));
  for (const v of ALL_VIEWS) $('view-' + v).classList.toggle('hidden', true);
  if (view === 'builder') { $('view-builder').classList.remove('hidden'); builder.show(); }
  else if (view === 'code') { $('view-code').classList.remove('hidden'); codeView.show(); }
  else if (view === 'voxa') {
    if (hasMapPanels()) { $('view-mapmodels').classList.remove('hidden'); mapModelsView.show(); }
    else { $('view-voxa').classList.remove('hidden'); voxaView.show(); }
  }
  else if (view === 'audio') { $('view-audio').classList.remove('hidden'); audioView.show(); }
  else if (view === 'ui') { $('view-ui').classList.remove('hidden'); uiView.show(); }
  else if (view === 'weather') { $('view-weather').classList.remove('hidden'); weatherView.show(); }
  updateStatusBar();
}

/* ------------------------------- 命令任务 & 输出 ------------------------------- */

async function runAction(action, extra = {}, silent = false) {
  if (!state.project) return null;
  if (state.job && state.jobPoll) {
    toast('已有命令在运行中，请等待或点停止', 'err');
    return null;
  }
  try {
    const res = await api(`/api/projects/${state.project.id}/run`, { method: 'POST', body: { action, ...extra } });
    setLogCollapsed(false);
    const job = await pollJob(res.jobId, action);
    if (job && job.status === 'done' && action !== 'dev' && !silent) {
      if (action === 'build') { toast('构建成功', 'ok'); codeView.refreshTree(); }
      else if (action === 'check') toast('检查通过', 'ok');
      else if (action === 'upload') toast('发布命令已执行，查看输出', 'ok');
    } else if (job && job.status === 'error' && !silent) {
      toast(actionLabel(action) + '失败（退出码 ' + job.code + '），请查看输出', 'err');
    }
    return job;
  } catch (e) {
    toast(e.message, 'err');
    return null;
  }
}

function actionLabel(a) {
  return ({
    build: '构建', check: '检查', dev: '预览', upload: '发布', install: '安装依赖', create: '创建项目',
    'voxa-preview': 'voxa preview', 'voxa-export': 'voxa export', 'voxa-upload': 'voxa upload',
    inspect: '项目体检', 'check-update': '检查 CLI 更新', doctor: 'CLI 体检', sdk: '更新 SDK', 'sdk-box3': '更新 SDK（Box3）',
    delivery: 'CI 交付', 'delivery-rotate': '更换交付密钥', 'delivery-revoke': '解除交付', link: '关联云端作品',
    cover: '生成封面', 'assets-add': '添加素材', 'boxplay-setup': '安装 Skills / MCP', 'boxplay-import': '导入 .boxproject',
  })[a] || a;
}

/* ------------------------------ 发布到 BoxPlay ------------------------------ */
function openPublishDialog() {
  if (!state.project) return;
  const isMap = state.project?.kind === 'map';
  const curVer = state.projectData?.project?.map?.lastPublish?.version || state.project.map?.lastPublish?.version || '1.0.0';
  const verIn = h('input', { class: 'input mono', value: curVer, placeholder: '1.0.0', autocomplete: 'off' });
  const notesIn = h('textarea', { class: 'input', rows: 3, placeholder: '这次更新了什么？（会作为 BoxPlay 更新说明）' });
  const pubChk = h('input', { type: 'checkbox', checked: true });
  const errEl = h('div', { class: 'err-line' }, '');
  const form = h('div', { class: 'pub-form' },
    h('div', { class: 'field' }, h('label', null, '版本号'), verIn),
    h('div', { class: 'field' }, h('label', null, '更新说明'), notesIn),
    h('label', { class: 'pub-check' }, pubChk, h('span', null, '上传后提交公开更新（平台可能审核，通过后所有人可玩）')),
  );
  // 进度区（点发布后才出现）
  const stageEl = h('div', { class: 'pub-stage' }, '');
  const logEl = h('pre', { class: 'pub-log mono' }, '');
  const confirmBtn = h('button', { class: 'btn accent sm pub-confirm hidden', type: 'button', onclick: () => { if (bpState && bpState.approvalUrl) window.open(bpState.approvalUrl, '_blank'); } }, '在浏览器中确认上传');
  const resultEl = h('div', { class: 'pub-result hidden' }, '');
  const prog = h('div', { class: 'pub-progress hidden' },
    h('div', { class: 'pub-stage-row' }, h('span', { class: 'pub-spinner' }), stageEl),
    confirmBtn,
    h('div', { class: 'pub-confirm-hint hidden' }, '如果确认页没有弹出，点上面的按钮打开；在 BoxPlay 页面里点「确认上传」后这里会自动继续。'),
    logEl,
    resultEl,
  );
  let bpState = null, pollTimer = null, btn = null, cancelBtn = null, running = false, openedOnce = false, firstLine = true;

  const stopPoll = () => { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } };
  const setStage = (t) => { stageEl.textContent = t || ''; };

  const applyView = (p) => {
    bpState = p;
    setStage(p.message || '');
    const lines = p.lines || [];
    if (firstLine && lines.length) { logEl.textContent = ''; firstLine = false; }
    logEl.textContent = lines.slice(-40).join('\n');
    logEl.scrollTop = logEl.scrollHeight;
    if (p.approvalUrl) {
      confirmBtn.classList.remove('hidden');
      confirmBtn.nextSibling?.classList?.remove?.('hidden');
      if (!openedOnce) {
        openedOnce = true;
        try { window.open(p.approvalUrl, '_blank'); } catch { /* 手动点按钮 */ }
      }
    }
    if (p.stage === 'done' && p.result) {
      running = false; stopPoll();
      prog.classList.add('done');
      const r = p.result;
      prog.querySelector('.pub-spinner')?.classList.add('hidden');
      confirmBtn.classList.add('hidden');
      clear(resultEl); resultEl.classList.remove('hidden');
      const badge = r.published ? '已公开发布' : (r.publicationStatus === 'pending' ? '等待平台审核' : '已上传');
      resultEl.append(
        h('div', { class: 'pub-result-head' }, icon('upload', 14), h('span', null, `上传完成 · ${badge}`)),
        h('div', { class: 'pub-result-row mono' }, '作品 ID  ', r.workId || '—'),
        h('div', { class: 'pub-result-actions' },
          r.manageUrl ? h('a', { class: 'btn sm', href: r.manageUrl, target: '_blank', rel: 'noreferrer' }, '打开 BoxPlay 作品页') : null,
          r.playUrl ? h('a', { class: 'btn accent sm', href: r.playUrl, target: '_blank', rel: 'noreferrer' }, '试玩') : null,
        ),
      );
      if (btn) { btn.disabled = true; btn.textContent = '已发布'; }
      if (cancelBtn) cancelBtn.textContent = '关闭';
      toast(`已发布「${p.title}」到 BoxPlay`, 'ok');
      const lp = { id: p.id, version: p.version || '1.0.0', at: p.endedAt || Date.now(), workId: r.workId, playUrl: r.playUrl, published: r.published };
      if (state.projectData?.project?.map) state.projectData.project.map.lastPublish = lp;
      if (state.project.map) state.project.map.lastPublish = lp;
      return;
    }
    if (p.stage === 'error') {
      running = false; stopPoll();
      prog.querySelector('.pub-spinner')?.classList.add('hidden');
      confirmBtn.classList.add('hidden');
      errEl.textContent = '发布失败：' + (p.error || p.message || '未知错误');
      if (btn) { btn.disabled = false; btn.textContent = '重试'; }
      if (cancelBtn) cancelBtn.textContent = '关闭';
    }
  };

  const poll = async () => {
    if (!bpState?.id) return;
    try {
      const r = await api('/api/boxplay-publish/' + bpState.id);
      if (r?.publish) applyView(r.publish);
    } catch { /* 网络抖动下一轮再试 */ }
  };

  const submit = async () => {
    if (running) return;
    if (!verIn.value.trim()) { errEl.textContent = '请填写版本号'; verIn.focus(); return; }
    errEl.textContent = '';
    running = true; openedOnce = false; firstLine = true;
    prog.classList.remove('hidden', 'done');
    prog.querySelector('.pub-spinner')?.classList.remove('hidden');
    resultEl.classList.add('hidden'); clear(resultEl);
    confirmBtn.classList.add('hidden');
    logEl.textContent = '';
    setStage('正在提交到内嵌 BoxPlay CLI…');
    if (btn) { btn.disabled = true; btn.textContent = '正在发布…'; }
    form.classList.add('locked');
    [verIn, notesIn, pubChk].forEach((el) => { el.disabled = true; });
    try {
      const r = await api('/api/boxplay-publish', { method: 'POST', body: { projectId: state.project.id, version: verIn.value.trim(), notes: notesIn.value.trim(), publish: !!pubChk.checked } });
      applyView(r.publish);
      stopPoll();
      pollTimer = setInterval(poll, 1200);
    } catch (e) {
      running = false;
      prog.classList.add('hidden');
      errEl.textContent = e.message;
      if (btn) { btn.disabled = false; btn.textContent = '发布到 BoxPlay'; }
      form.classList.remove('locked');
      [verIn, notesIn, pubChk].forEach((el) => { el.disabled = false; });
    }
  };

  customModal({
    title: '发布到 BoxPlay',
    subtitle: `${state.project.title || state.project.name} · ${isMap ? '地图工程自动打成静态运行包（内核 / 体素 / 模型 / 音乐 / 界面 / 天气）' : 'Box3 工程构建后上传 dist'}，经内嵌 BoxPlay CLI 上传到 dao3.fun`,
    width: 560,
    body: [
      form,
      prog,
      errEl,
      h('div', { class: 'pub-hint mono' }, isMap ? '发布目标：BoxPlay（dao3.fun）作品 · 首次上传需在确认页授权，之后复用同一个作品 ID 更新' : '发布目标：BoxPlay（dao3.fun）作品 · 使用项目 boxplay.json 里的作品 ID 更新'),
    ],
    actions: (close) => [
      (cancelBtn = h('button', { class: 'btn ghost', onclick: async () => {
        if (running && bpState?.id) { try { await api(`/api/boxplay-publish/${bpState.id}/cancel`, { method: 'POST' }); } catch { /* ignore */ } }
        stopPoll(); close(null);
      } }, '取消')),
      (btn = h('button', { class: 'btn accent', onclick: () => submit() }, '发布到 BoxPlay')),
    ],
    onMount: () => { /* 输入框默认焦点由 customModal 处理 */ },
  });
}

function pollJob(jobId, action) {
  return new Promise((resolve) => {
    state.job = { id: jobId, action };
    updateStatusBar();
    $('log-stop').classList.remove('hidden');
    setJobStatus(actionLabel(action) + ' 运行中…', 'run');
    if (state.jobPoll) clearInterval(state.jobPoll);
    let finished = false;
    const tick = async () => {
      if (finished) return;
      let job;
      try { job = await api('/api/jobs/' + jobId); } catch { return; }
      if (state.logJobId !== jobId) { $('log-body').innerHTML = ''; state.logJobId = jobId; state.logRendered = 0; }
      if (job.lines.length > state.logRendered) {
        appendLogLines(job.lines.slice(state.logRendered));
        state.logRendered = job.lines.length;
      }
      if (job.status === 'running') {
        setJobStatus(actionLabel(action) + ' 运行中…', 'run');
        if (action === 'dev' && job.url && !state.previewJobId) {
          state.previewJobId = jobId;
          openPreview(job.url);
        }
        return;
      }
      finished = true;
      clearInterval(state.jobPoll); state.jobPoll = null;
      $('log-stop').classList.add('hidden');
      state.job = null;
      if (job.status === 'done') setJobStatus(actionLabel(action) + ' 完成', 'ok');
      else if (job.status === 'stopped') setJobStatus(actionLabel(action) + ' 已停止', '');
      else setJobStatus(actionLabel(action) + ' 失败（退出码 ' + job.code + '）', 'err');
      updateStatusBar();
      resolve(job);
    };
    tick();
    state.jobPoll = setInterval(tick, 450);
  });
}

/* --------------------------------- 预览层 --------------------------------- */

function previewSrcFor(url) {
  // 服务端在 PORT+1 起了去 CSP 的预览反代，iframe 走它
  if (location.protocol.startsWith('http')) return `${location.protocol}//${location.hostname}:${Number(location.port || 80) + 1}/`;
  return url;
}
function openPreview(url) {
  $('preview-url').textContent = url;
  const lbl = document.getElementById('pv-label-txt');
  if (lbl) lbl.textContent = isBox3Import() ? 'BoxPlay 运行 · 本地游戏服务' : (isMapProject() ? '本地预览' : '本地预览');
  $('preview-loading').classList.remove('hidden');
  $('preview-frame').src = previewSrcFor(url);
  $('preview-overlay').classList.remove('hidden');
}
function closePreview() {
  $('preview-overlay').classList.add('hidden');
  $('preview-frame').src = 'about:blank';
  if (state.previewJobId) {
    api(`/api/jobs/${state.previewJobId}/stop`, { method: 'POST', body: {} }).catch(() => {});
    state.previewJobId = null;
  }
}