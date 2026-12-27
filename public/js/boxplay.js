// BoxPlay 中心（1.8.0）：账号与体检 · 云端接管 · 项目工具（inspect / check --online / cover / delivery / SDK / dev 选项）· 素材库 · CLI 命令参考
// 所有动作都走内嵌 BoxPlay CLI（vendor/boxplay/boxplay.cjs），与终端里敲 boxplay 完全等价。
import { api, h, clear, toast, confirmModal, customModal } from './api.js';
import { icon } from './icons.js';

const pad = (n) => String(n).padStart(2, '0');
const fmtDT = (ts) => { if (!ts) return '—'; const d = new Date(ts); return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fmtBytes = (n) => { n = Number(n) || 0; if (n < 1024) return n + ' B'; if (n < 1048576) return (n / 1024).toFixed(1) + ' KB'; return (n / 1048576).toFixed(1) + ' MB'; };
const BP_SITE = 'https://dao3.fun';
const manageUrl = (wid) => `${BP_SITE}/works?plugin=${encodeURIComponent(wid)}`;
const WORK_ID_RE = /^[A-Za-z0-9_-]{6,80}$/;

async function copyText(txt, msg) {
  try { await navigator.clipboard.writeText(String(txt)); toast(msg || '已复制', 'ok'); }
  catch { toast('复制失败，请手动选择复制', 'err'); }
}
async function watchJob(jobId, onTick) {
  for (;;) {
    let j = null;
    try { j = await api('/api/jobs/' + jobId); } catch { /* 重试 */ }
    if (onTick && j) onTick(j);
    if (j && j.status !== 'running') return j;
    await new Promise((r) => setTimeout(r, 650));
  }
}
function loadDevOpts() {
  try {
    const o = JSON.parse(localStorage.getItem('b3.devOpts') || '{}') || {};
    return { with: Array.isArray(o.with) ? o.with : [], players: Number(o.players) || 1, scene: String(o.scene || ''), noInspector: !!o.noInspector };
  } catch { return { with: [], players: 1, scene: '', noInspector: false }; }
}

const TABS = [
  ['account', '账号与体检', 'user'],
  ['cloud', '云端接管', 'cloud'],
  ['tools', '项目工具', 'wrench'],
  ['assets', '素材库', 'boxes'],
  ['commands', '命令参考', 'terminal'],
];
const CATEGORIES = [['', '全部分类'], ['character', 'character · 角色'], ['prop', 'prop · 道具'], ['vehicle', 'vehicle · 载具'], ['building', 'building · 建筑'], ['scene', 'scene · 场景'], ['effect', 'effect · 特效'], ['other', 'other · 其他']];
const DEV_WITH = [
  ['user', '玩家资料', 'user：读取 BoxPlay 玩家昵称 / 头像'],
  ['storage', '云存档', 'storage：读写云端存档（按玩家隔离）'],
  ['leaderboards', '排行榜', 'leaderboards：提交与读取排行榜'],
  ['multiplayer', '联机', 'multiplayer：多玩家房间与同步'],
];
const COMMANDS = [
  ['status', '查看 BoxPlay 登录状态（JSON：站点 / 设备 / 到期时间）', '本页「账号与体检」'],
  ['login / logout', '设备授权登录 / 退出登录', '世界 · 账号页'],
  ['setup', '安装 Skills（~/.agents/skills）、MCP 配置（~/.boxplay/mcp.json）与全局 CLI 入口', '本页「安装 Skills 与 MCP」'],
  ['link <work-id>', '把当前工作区关联到已存在的 BoxPlay 作品（写入 boxplay.json 的 workId）', '本页「关联云端作品 / 云端接管」'],
  ['check-update', '检查 CLI 版本更新（返回 currentVersion / latestVersion）', '本页「检查 CLI 更新」'],
  ['doctor [--online]', '体检：CLI / SDK / Skills / protocol；--online 同时对比宿主机版本', '本页「体检 / 在线体检」'],
  ['inspect [build-dir-or-zip]', '解析工程：框架、入口、路由、素材数量、cover、诊断与推荐配置', '本页「项目体检」'],
  ['sdk [box3]', '安装 / 更新 @boxplay/sdk（box3：同时安装 @boxplay/box3）', '本页「更新 SDK」'],
  ['import <file.boxproject>', '导入神岛 .boxproject：--list-maps / --out / --map / --entry-map / --block-schema / --allow-missing-terrain', '本页「导入 .boxproject」'],
  ['check [build-dir] [--online] [--notes]', '检查构建产物（摘要、能力声明、元数据、场景、诊断）；--online 向平台核对', '本页「在线检查」/ 构建按钮'],
  ['dev [build-dir]', '本地真实浏览器预览：--scene / --with user,storage,leaderboards,multiplayer / --players 1-8 / --no-inspector', '本页「预览选项」/ 顶栏预览'],
  ['upload [build-dir]', '上传私有版本 / 更新作品：--publish 提交公开更新，--notes 写更新说明', '顶栏「发布」对话框'],
  ['cover [title]', 'AI 生成 768×1024 WebP 封面（≤1MB，每天 30 张）：--description / --content / --ref ×3 / --dimension 2d|3d / --out', '本页「生成封面」'],
  ['assets search [kw]', '搜索素材库：--scope gallery|mine / --category / --limit 1-18 / --cursor', '本页「素材库」'],
  ['assets add <id>', '把素材库里的 VOXA 模型添加 / 导入到项目：--out 输出路径', '本页「素材库 · 添加进项目」'],
  ['assets download <id>', '下载素材原始文件：--out 输出路径', '素材库卡片 · 下载'],
  ['voxa build / inspect / preview / export / upload', 'VOXA 模型：构建、解析、预览、导出 GLB、上传模型库（--motion / --time / --glb / --update / --category / --public / --private）', '模型（voxa）视图'],
  ['delivery [rotate|revoke]', 'CI 持续交付：查看 / 同步交付配置；rotate 更换上传密钥；revoke 解除交付', '本页「CI 交付」'],
  ['mcp [--site]', '以 MCP 服务器模式运行（供 AI 客户端调用 BoxPlay 工具）', '终端 / AI 客户端配置'],
];

export const boxplayView = {
  el: null, cb: null, mounted: false,
  tab: 'account',
  loading: false, loaded: false,
  status: null, works: [], templates: null,
  doctor: null, doctorBusy: false, doctorOnline: false,
  update: null, updateBusy: false,
  setupMsg: '', setupBusy: false,
  importing: null, // { jobId, outDir, status, error }
  inspect: null, inspectBusy: false, inspectErr: '',
  online: null, onlineBusy: false, onlineErr: '',
  coverBusy: false, deliveryBusy: false,
  assets: { query: '', scope: 'gallery', category: '', models: [], nextCursor: null, total: 0, loading: false, loaded: false, error: '' },
  devOpts: loadDevOpts(),

  mount(cb) {
    this.cb = cb || {};
    this.el = document.getElementById('view-boxplay');
    this.mounted = true;
  },

  async show(tab) {
    if (!this.mounted) this.mount(this.cb);
    if (tab) this.tab = tab;
    this.render();
    await this.loadAll();
    if (this.tab === 'tools') await this.ensureInspect();
    if (this.tab === 'assets' && !this.assets.loaded) this.searchAssets(true);
  },
  hide() {},

  /* ------------------------------ 数据 ------------------------------ */
  async loadAll(refreshTemplates) {
    this.loading = true;
    const jobs = [api('/api/boxplay/cloud').catch(() => null), api('/api/boxplay/check-update').catch(() => null)];
    if (refreshTemplates || !this.templates) jobs.push(api('/api/templates').catch(() => null));
    const [cloud, upd, tpl] = await Promise.all(jobs);
    this.loading = false; this.loaded = true;
    if (cloud) { this.status = cloud.status || null; this.works = cloud.works || []; }
    if (upd) this.update = upd;
    if (tpl && tpl.templates) this.templates = tpl.templates;
    this.render();
    if (this.tab === 'tools') this.ensureInspect();
    if (this.tab === 'assets' && !this.assets.loaded) this.searchAssets(true);
  },

  async ensureInspect() {
    const p = this.cb?.state?.project;
    if (!p) return;
    if (this.inspect && this.inspect.__pid === p.id) return;
    if (this.inspectBusy) return;
    this.inspectBusy = true; this.inspectErr = '';
    this.renderTab();
    try {
      const r = await api(`/api/projects/${p.id}/inspect`, { method: 'POST', body: {} });
      this.inspect = { ...(r.inspect || {}), __pid: p.id };
      this.online = null;
    } catch (e) { this.inspectErr = e.message || String(e); }
    this.inspectBusy = false;
    this.renderTab();
  },

  linkedWork(projectId) {
    return this.works.find((w) => w.projectId === projectId) || null;
  },

  /* ------------------------------ 动作 ------------------------------ */
  async runDoctor(online) {
    if (this.doctorBusy) return;
    this.doctorBusy = true; this.doctorOnline = !!online;
    const p = this.cb?.state?.project;
    const q = `?online=${online ? 1 : 0}` + (p && this.tab === 'tools' ? `&projectId=${p.id}` : '');
    try {
      const r = await api('/api/boxplay/doctor' + q);
      this.doctor = { ...r, at: Date.now(), online: !!online };
      if (!r.ok && r.error) toast('体检：' + r.error, 'err');
    } catch (e) { toast('体检失败：' + e.message, 'err'); }
    this.doctorBusy = false;
    this.renderTab();
  },

  async runCheckUpdate(force) {
    if (this.updateBusy) return;
    this.updateBusy = true;
    this.renderTab();
    try { this.update = await api('/api/boxplay/check-update' + (force ? '?force=1' : '')); }
    catch (e) { toast('检查更新失败：' + e.message, 'err'); }
    this.updateBusy = false;
    this.renderTab();
  },

  async runSetup() {
    const ok = await confirmModal('安装 / 更新 Skills 与 MCP',
      '将运行内嵌 CLI 的 boxplay setup：\n• 安装 / 更新 Skills 到 ~/.agents/skills\n• 写入 MCP 配置 ~/.boxplay/mcp.json\n• 注册全局 CLI 入口 ~/.boxplay/boxplay.cjs\n\n可能覆盖同名旧文件，继续吗？', '运行 setup', false);
    if (!ok) return;
    this.setupBusy = true; this.setupMsg = '正在运行 boxplay setup…';
    this.renderTab();
    try {
      const r = await api('/api/boxplay/setup', { method: 'POST', body: {} });
      const job = await watchJob(r.jobId);
      this.setupMsg = job.status === 'done' ? 'setup 完成（Skills / MCP / CLI 入口已就绪）' : `setup 结束：${job.status}（退出码 ${job.code ?? '?'}），详见输出面板`;
      toast(job.status === 'done' ? 'boxplay setup 完成' : 'setup 未完全成功，请看输出', job.status === 'done' ? 'ok' : 'err');
      this.loadAll();
    } catch (e) { this.setupMsg = 'setup 失败：' + e.message; toast(this.setupMsg, 'err'); }
    this.setupBusy = false;
    this.renderTab();
  },

  async linkWork(projectId, wid, inputEl) {
    wid = String(wid || '').trim();
    if (!WORK_ID_RE.test(wid)) return toast('作品 ID 格式不对（形如 4d1d66dd-16b8-418d-9872-6188f9c6bf8e）', 'err');
    if (inputEl) inputEl.disabled = true;
    try {
      const r = await api('/api/boxplay/link', { method: 'POST', body: { projectId, workId: wid } });
      toast(r.output || '已关联云端作品', 'ok');
      await this.loadAll();
      if (this.inspect) this.inspect = null;
      if (this.tab === 'tools') this.ensureInspect();
    } catch (e) { toast(e.message, 'err'); }
    if (inputEl) inputEl.disabled = false;
  },

  async takeover(wid, title, template) {
    wid = String(wid || '').trim();
    if (!WORK_ID_RE.test(wid)) return toast('请输入 BoxPlay 作品 ID（形如 4d1d66dd-16b8-418d-9872-6188f9c6bf8e）', 'err');
    toast('正在创建本地工程并接管云端作品…');
    try {
      const r = await api('/api/boxplay/takeover', { method: 'POST', body: { workId: wid, title: String(title || '').trim(), template: template || undefined } });
      this.cb.refreshConfig?.();
      if (r.existing) {
        toast('这个云端作品已经关联到本地项目了，正在打开', 'ok');
        void this.cb.openProject(r.existing.id);
        return;
      }
      toast(`已接管「${r.project?.title || title || wid.slice(0, 8)}」到本地工程` + (r.linked ? '' : '（link 将在上传时校验）'), 'ok');
      this.loadAll();
      void this.cb.openProject(r.project.id);
    } catch (e) { toast(e.message, 'err'); }
  },

  async pickImportFile() {
    let r;
    try { r = await api('/api/dialog/pick-file', { method: 'POST', body: { prompt: '选择神岛 Box3 工程文件 (.boxproject)', exts: ['boxproject'] } }); }
    catch (e) { return toast('选择文件失败：' + e.message, 'err'); }
    if (!r.path) return;
    toast('正在解析 .boxproject…');
    let scan;
    try { scan = await api('/api/boxplay/import/scan', { method: 'POST', body: { file: r.path } }); }
    catch (e) { return toast(e.message, 'err'); }
    this.openImportDialog(r.path, scan.maps, scan.raw || '');
  },

  openImportDialog(file, maps, raw) {
    const baseName = String(file).split(/[\\/]/).pop().replace(/\.boxproject$/i, '') || 'imported-map';
    const ws = this.cb?.state?.config?.workspace || '';
    const outIn = h('input', { class: 'input mono', value: ws ? `${ws.replace(/[\\/]+$/, '')}/${baseName}` : baseName, autocomplete: 'off', spellcheck: 'false' });

    let mapList = Array.isArray(maps) ? maps : null;
    const checks = [];
    const mapBox = h('div', { class: 'bpx-imp-maps' });
    if (mapList && mapList.length) {
      for (const mm of mapList) {
        const id = typeof mm === 'string' ? mm : String(mm.id ?? mm.mapId ?? mm.name ?? mm.title ?? '');
        const label = typeof mm === 'string' ? mm : String(mm.name || mm.title || mm.displayName || id);
        const extra = mm && typeof mm === 'object' ? [mm.shape && Array.isArray(mm.shape) ? mm.shape.join('×') : '', mm.voxels ? Number(mm.voxels).toLocaleString() + ' 体素' : ''].filter(Boolean).join(' · ') : '';
        if (!id) continue;
        const cbx = h('input', { type: 'checkbox', checked: true, value: id });
        checks.push(cbx);
        mapBox.append(h('label', { class: 'bpx-imp-map' }, cbx, h('span', { class: 'mono' }, label), extra ? h('small', null, extra) : null));
      }
    }
    if (!checks.length) {
      mapBox.append(h('div', { class: 'hint' }, '没有返回可勾选的地图列表：将按工程文件里的默认地图导入（全部地图）。'));
      if (raw) mapBox.append(h('pre', { class: 'bpx-pre mono' }, raw.slice(-1200)));
    }
    // 入口地图：跟勾选联动刷新
    const entrySel = h('select', { class: 'input' });
    const refreshEntry = () => {
      clear(entrySel);
      entrySel.append(h('option', { value: '' }, '自动（沿用工程文件）'));
      for (const c of checks) if (c.checked) entrySel.append(h('option', { value: c.value }, c.value));
    };
    checks.forEach((c) => c.addEventListener('change', refreshEntry));
    refreshEntry();
    const schemaSel = h('select', { class: 'input' },
      h('option', { value: 'auto' }, 'auto · 自动选择'),
      h('option', { value: 'current' }, 'current · 当前方块 schema'),
      h('option', { value: 'legacy' }, 'legacy · 旧版兼容'),
    );
    const allowTerrain = h('input', { type: 'checkbox' });

    void customModal({
      title: '导入 .boxproject',
      subtitle: baseName,
      width: 520,
      body: [
        h('div', { class: 'field' }, h('label', null, '地图'), mapBox),
        h('div', { class: 'bpx-row2' },
          h('div', { class: 'field' }, h('label', null, '入口地图'), entrySel),
          h('div', { class: 'field' }, h('label', null, '方块 schema'), schemaSel),
        ),
        h('div', { class: 'field' }, h('label', null, '输出目录'), outIn),
        h('label', { class: 'pub-check' }, allowTerrain, h('span', null, '允许缺失地形（--allow-missing-terrain）')),
        h('div', { class: 'hint' }, '导入后会自动 npm install，完成后自动打开工程。'),
      ],
      actions: (close) => [
        h('button', { class: 'btn sm', type: 'button', onclick: () => close(null) }, '取消'),
        h('button', { class: 'btn accent sm', type: 'button', onclick: async () => {
          const picked = checks.filter((c) => c.checked).map((c) => c.value);
          if (checks.length && !picked.length) { toast('至少勾选一张地图', 'err'); return; }
          close(true);
          await this.startImport({ file, maps: picked, entryMap: entrySel.value, outDir: outIn.value.trim(), blockSchema: schemaSel.value, allowMissingTerrain: allowTerrain.checked });
        } }, '开始导入'),
      ],
    });
  },

  async startImport(opts) {
    try {
      const r = await api('/api/boxplay/import/start', { method: 'POST', body: opts });
      this.importing = { jobId: r.jobId, outDir: r.outDir, status: 'running' };
      this.tab = 'account'; this.render(); this.renderTab();
      toast('开始导入 .boxproject…');
      const job = await watchJob(r.jobId, (j) => {
        if (this.importing && this.importing.jobId === r.jobId) {
          this.importing.status = j.status; this.importing.lines = (j.lines || []).slice(-3); this.renderTab();
        }
      });
      this.importing.status = job.status; this.importing.code = job.code;
      if (job.status === 'done' && this.importing.outDir && this.importing.outDir !== 'import') {
        try {
          const reg = await api('/api/projects/open', { method: 'POST', body: { path: this.importing.outDir } });
          if (reg.project && reg.project.id) {
            toast('导入完成，正在打开工程', 'ok');
            this.importing.status = 'opened';
            this.renderTab();
            this.cb.refreshConfig?.();
            void this.cb.openProject(reg.project.id);
            return;
          }
        } catch (e) { toast('导入完成，但打开工程失败：' + e.message, 'err'); }
      } else if (job.status === 'done') {
        toast('导入完成', 'ok');
      } else {
        toast('导入失败（退出码 ' + (job.code ?? '?') + '），详见输出', 'err');
      }
      this.renderTab();
    } catch (e) { toast('导入失败：' + e.message, 'err'); }
  },

  async runInspect() {
    const p = this.cb?.state?.project; if (!p) return;
    this.inspectBusy = true; this.inspectErr = ''; this.renderTab();
    try { const r = await api(`/api/projects/${p.id}/inspect`, { method: 'POST', body: {} }); this.inspect = { ...(r.inspect || {}), __pid: p.id }; }
    catch (e) { this.inspectErr = e.message || String(e); }
    this.inspectBusy = false; this.renderTab();
  },

  async runOnlineCheck() {
    const p = this.cb?.state?.project; if (!p || this.onlineBusy) return;
    this.onlineBusy = true; this.onlineErr = ''; this.renderTab();
    try { const r = await api(`/api/projects/${p.id}/check-online`, { method: 'POST', body: {} }); this.online = r.check || null; }
    catch (e) { this.onlineErr = e.message || String(e); }
    this.onlineBusy = false; this.renderTab();
  },

  async openCoverDialog() {
    const p = this.cb?.state?.project; if (!p) return;
    const ins = this.inspect || {};
    const titleIn = h('input', { class: 'input', value: ins.title || p.title || '', placeholder: '封面标题（默认作品标题）', autocomplete: 'off' });
    const descIn = h('textarea', { class: 'input', rows: 2, placeholder: '描述你想生成的封面：画面主体、氛围、构图…' });
    const contentPath = { v: '' };
    const contentLabel = h('span', { class: 'hint' }, '未选择（可选：写一份素材说明让 AI 参考）');
    const refs = [];
    const refsBox = h('div', { class: 'bpx-refs' });
    const renderRefs = () => {
      clear(refsBox);
      refs.forEach((rf, i) => refsBox.append(h('span', { class: 'bpx-ref' }, h('span', { class: 'mono' }, String(rf).split(/[\\/]/).pop()), h('button', { class: 'icon-btn', type: 'button', title: '移除', onclick: () => { refs.splice(i, 1); renderRefs(); } }, icon('x', 11)))));
      if (!refs.length) refsBox.append(h('span', { class: 'hint' }, '未选择（可选，最多 3 张参考图，≤2MB / 张）'));
    };
    renderRefs();
    const dimSel = h('select', { class: 'input' },
      h('option', { value: '' }, '自动判断'),
      h('option', { value: '2d' }, '2d · 平面插画'),
      h('option', { value: '3d' }, '3d · 立体渲染'),
    );
    const outIn = h('input', { class: 'input mono', value: 'public/boxplay-cover.webp', autocomplete: 'off', spellcheck: 'false' });
    void customModal({
      title: 'AI 生成作品封面',
      subtitle: 'boxplay cover · 768×1024 WebP · 每天 30 张',
      width: 520,
      body: [
        h('div', { class: 'field' }, h('label', null, '标题'), titleIn),
        h('div', { class: 'field' }, h('label', null, '封面描述'), descIn),
        h('div', { class: 'field' }, h('label', null, '素材说明文件'), h('div', { class: 'bpx-inline' },
          h('button', { class: 'btn sm', type: 'button', onclick: async () => {
            const r = await api('/api/dialog/pick-file', { method: 'POST', body: { prompt: '选择素材说明文件（md / txt / json / 图片）', exts: ['md', 'txt', 'json', 'png', 'jpg', 'jpeg', 'webp'] } }).catch(() => null);
            if (r && r.path) { contentPath.v = r.path; contentLabel.textContent = String(r.path).split(/[\\/]/).pop(); }
          } }, '选择文件…'), contentLabel)),
        h('div', { class: 'field' }, h('label', null, '参考图（最多 3 张）'), h('div', { class: 'bpx-inline' },
          h('button', { class: 'btn sm', type: 'button', onclick: async () => {
            if (refs.length >= 3) return toast('最多 3 张参考图', 'err');
            const r = await api('/api/dialog/pick-file', { method: 'POST', body: { prompt: '选择参考图（png / jpg / webp）', exts: ['png', 'jpg', 'jpeg', 'webp'] } }).catch(() => null);
            if (r && r.path) { refs.push(r.path); renderRefs(); }
          } }, '添加参考图…'), refsBox)),
        h('div', { class: 'bpx-row2' },
          h('div', { class: 'field' }, h('label', null, '画面维度'), dimSel),
          h('div', { class: 'field' }, h('label', null, '输出路径（项目内）'), outIn),
        ),
        h('div', { class: 'hint' }, '生成在后台任务里跑，进度看底部输出面板。'),
      ],
      actions: (close) => [
        h('button', { class: 'btn sm', type: 'button', onclick: () => close(null) }, '取消'),
        h('button', { class: 'btn accent sm', type: 'button', onclick: async () => {
          close(true);
          const job = await this.cb.runAction('cover', {
            title: titleIn.value.trim(), description: descIn.value.trim(), content: contentPath.v,
            refs: [...refs], dimension: dimSel.value, out: outIn.value.trim(),
          });
          if (job && job.status === 'done') { toast('封面已生成：' + outIn.value.trim(), 'ok'); this.runInspect(); }
        } }, '生成封面'),
      ],
    });
  },

  async runDelivery(op) {
    if (op === 'revoke') {
      const ok = await confirmModal('解除 CI 交付', '将运行 boxplay delivery revoke：会删除工程里的交付配置并让已签发的上传密钥失效。\n确定解除吗？', '解除交付', true);
      if (!ok) return;
    }
    const job = await this.cb.runAction('delivery', { op: op || '' });
    if (job && job.status === 'done') { toast(op === 'rotate' ? '交付密钥已更换' : op === 'revoke' ? '已解除交付' : '交付配置已同步', 'ok'); this.runInspect(); }
  },

  async startAssetsAdd(m) {
    const p = this.cb?.state?.project;
    if (!p) return toast('先打开一个 Box3 工程，再把素材加进去', 'err');
    const safe = String(m.label || 'model').replace(/[^\w.-]/g, '_').slice(0, 40) || 'model';
    const out = 'public/assets/models/' + safe + '.glb';
    const job = await this.cb.runAction('assets-add', { id: m.id, label: m.label, out });
    if (job && job.status === 'done') toast(`已添加模型 ${m.label}.glb → ${out}`, 'ok');
  },

  async searchAssets(reset) {
    const a = this.assets;
    if (a.loading) return;
    if (reset) { a.models = []; a.nextCursor = null; a.error = ''; }
    a.loading = true; this.renderTab();
    try {
      const r = await api('/api/boxplay/assets/search', { method: 'POST', body: { query: a.query, scope: a.scope, category: a.category, limit: 12, cursor: reset ? undefined : (a.nextCursor || undefined) } });
      a.models = reset ? (r.models || []) : [...a.models, ...(r.models || [])];
      a.nextCursor = r.nextCursor || null; a.total = r.total || a.models.length; a.loaded = true;
    } catch (e) { a.error = e.message || String(e); if (reset) a.models = []; }
    a.loading = false; this.renderTab();
  },

  /* ------------------------------ 渲染 ------------------------------ */
  render() {
    const el = this.el || document.getElementById('view-boxplay');
    if (!el) return;
    this.el = el;
    clear(el);
    const st = this.cb?.state;
    const top = h('div', { class: 'bpx-top' },
      h('div', { class: 'bpx-brand' },
        h('span', { class: 'bpx-logo' }, icon('cloud', 16)),
        h('div', null,
          h('div', { class: 'bpx-title' }, 'BoxPlay 中心'),
          h('div', { class: 'bpx-sub' }, '内嵌 CLI 全功能 · 云端接管 · 体检 · 素材库 · CI 交付'),
        ),
      ),
      h('div', { class: 'bpx-top-acts' },
        h('button', { class: 'btn ghost sm', onclick: () => this.loadAll(true) }, icon('refresh', 12), '刷新'),
        st?.project
          ? h('button', { class: 'btn sm', onclick: () => this.cb.exitBoxplay?.() }, icon('exit', 12), '回到项目')
          : h('button', { class: 'btn sm', onclick: () => this.cb.goHome?.() }, icon('folder', 12), '项目中心'),
      ),
    );
    const nav = h('nav', { class: 'bpx-tabs' },
      ...TABS.map(([id, label, ic]) => h('button', { class: 'bpx-tab' + (this.tab === id ? ' active' : ''), onclick: () => this.switchTab(id) }, icon(ic, 13), h('span', null, label))),
    );
    const body = h('div', { class: 'bpx-body', id: 'bpx-body' });
    el.append(h('div', { class: 'bpx' }, top, nav, body));
    this.renderTab();
  },

  switchTab(id) {
    this.tab = id;
    this.render();
    if (id === 'tools') this.ensureInspect();
    if (id === 'assets' && !this.assets.loaded) this.searchAssets(true);
  },

  renderTab() {
    const body = document.getElementById('bpx-body');
    if (!body) return;
    clear(body);
    const fn = { account: () => this.tabAccount(body), cloud: () => this.tabCloud(body), tools: () => this.tabTools(body), assets: () => this.tabAssets(body), commands: () => this.tabCommands(body) }[this.tab];
    if (fn) fn();
    const tabs = this.el?.querySelectorAll('.bpx-tab');
    if (tabs) tabs.forEach((b, i) => b.classList.toggle('active', TABS[i][0] === this.tab));
  },

  $card(title, sub, ...children) {
    return h('section', { class: 'bpx-card' },
      h('div', { class: 'bpx-card-head' }, h('b', null, title), sub ? h('span', { class: 'bpx-card-sub' }, sub) : null),
      ...children,
    );
  },
  $kv(k, v, cls) {
    return h('div', { class: 'bpx-kv' }, h('span', { class: 'bpx-k' }, k), h('span', { class: 'bpx-v ' + (cls || '') }, v));
  },
  $chip(text, tone) { return h('span', { class: 'bpx-chip' + (tone ? ' ' + tone : '') }, text); },

  /* ----- 账号与体检 ----- */
  tabAccount(body) {
    const st = this.status, up = this.update;
    if (!st && this.loading) { body.append(h('div', { class: 'bpx-loading' }, '正在读取 BoxPlay 状态…')); return; }
    const authed = !!(st && st.authenticated);

    // 账号
    const accCard = this.$card('BoxPlay 账号', 'boxplay status',
      h('div', { class: 'bpx-status-line' },
        h('span', { class: 'bpx-dot ' + (authed ? 'ok' : 'warn') }),
        h('b', null, authed ? '已登录 BoxPlay' : '未登录 BoxPlay'),
        h('span', { class: 'bpx-chip ' + (st && st.embedded ? 'dim' : 'dim') }, st && st.embedded ? '内嵌 CLI' : '系统 CLI'),
        h('span', { class: 'bpx-chip dim mono' }, 'v' + ((st && st.version) || '?')),
        up && up.updateAvailable ? h('span', { class: 'bpx-chip warn' }, 'CLI 有新版 v' + up.latestVersion) : null,
      ),
      h('div', { class: 'bpx-kv-grid' },
        this.$kv('站点', (st && st.site) || BP_SITE, 'mono'),
        this.$kv('授权到期', st && st.expiresAt ? fmtDT(st.expiresAt) : '—', 'mono'),
        this.$kv('凭据存储', (st && st.keyStorage) || '—', 'mono'),
        this.$kv('设备 ID', st && st.deviceId ? String(st.deviceId).slice(0, 8) + '…' + String(st.deviceId).slice(-4) : '—', 'mono'),
      ),
      st && st.error && !authed ? h('div', { class: 'bpx-note warn' }, st.error) : null,
      h('div', { class: 'bpx-acts' },
        h('button', { class: 'btn accent sm', onclick: () => this.cb.showWorld?.('account') }, icon('user', 12), authed ? '账号管理 / 切换' : '去登录 BoxPlay'),
        h('button', { class: 'btn sm', onclick: () => this.loadAll() }, icon('refresh', 12), '刷新状态'),
        h('button', { class: 'btn sm', disabled: this.updateBusy, onclick: () => this.runCheckUpdate(true) }, icon('download', 12), this.updateBusy ? '检查中…' : '检查 CLI 更新'),
      ),
    );
    body.append(accCard);

    // 更新结果
    if (up) {
      const upCard = this.$card('CLI 版本', 'boxplay check-update',
        h('div', { class: 'bpx-kv-grid' },
          this.$kv('当前版本', 'v' + (up.currentVersion || (st && st.version) || '?'), 'mono'),
          this.$kv('最新版本', up.latestVersion ? 'v' + up.latestVersion : '—', 'mono'),
          this.$kv('状态', up.updateAvailable ? `可更新到 v${up.latestVersion}` : '已是最新', up.updateAvailable ? 'warn' : 'ok'),
        ),
        up.error ? h('div', { class: 'bpx-note warn' }, String(up.error)) : null,
        up.updateAvailable ? h('div', { class: 'bpx-note' }, 'Studio 内嵌的 CLI 随客户端版本一起升级；如需立刻用新版，可在终端执行 ', h('code', { class: 'mono' }, 'boxplay setup'), ' 或等待 Studio 下次发版。') : null,
      );
      body.append(upCard);
    }

    // 体检
    const dr = this.doctor;
    const docCard = this.$card('CLI 体检', 'boxplay doctor [--online]',
      h('div', { class: 'bpx-acts' },
        h('button', { class: 'btn sm', disabled: this.doctorBusy, onclick: () => this.runDoctor(false) }, icon('check', 12), this.doctorBusy && !this.doctorOnline ? '体检中…' : '本地体检'),
        h('button', { class: 'btn sm', disabled: this.doctorBusy, onclick: () => this.runDoctor(true) }, icon('external', 12), this.doctorBusy && this.doctorOnline ? '在线体检中…' : '在线体检（对比宿主机）'),
      ),
    );
    if (dr) {
      if (dr.result) {
        const r = dr.result;
        const sdk = r.sdk || {}, sk = r.skills || {}, host = r.host || {}, cli = r.cli || {};
        const grid = h('div', { class: 'bpx-kv-grid' },
          this.$kv('CLI', 'v' + (cli.version || '?'), 'mono'),
          this.$kv('SDK', `${sdk.version || '?'} / 期望 ${sdk.expected || '?'}`, 'mono ' + (sdk.status === 'current' ? 'ok' : sdk.status ? 'warn' : '')),
          this.$kv('协议', 'v' + (r.protocolVersion ?? '?'), 'mono'),
          this.$kv('Skills', `${sk.version || '?'} · ${sk.status || '?'}` + (Array.isArray(sk.missing) && sk.missing.length ? ` · 缺 ${sk.missing.length} 项` : ''), 'mono ' + (sk.status === 'current' ? 'ok' : 'warn')),
          this.$kv('宿主机', host.status ? `${host.status}${host.version ? ' · v' + host.version : ''}` : '—', 'mono ' + (host.status === 'current' ? 'ok' : host.status === 'unchecked' ? 'dim' : 'warn')),
          this.$kv('体检时间', fmtDT(dr.at) + (dr.online ? ' · 在线' : ''), 'mono'),
        );
        docCard.append(grid);
        if (host.hint) docCard.append(h('div', { class: 'bpx-note' }, host.hint));
        if (sdk.hint) docCard.append(h('div', { class: 'bpx-note' }, sdk.hint));
        if (sk.hint) docCard.append(h('div', { class: 'bpx-note' }, sk.hint));
        if (Array.isArray(sk.missing) && sk.missing.length) docCard.append(h('div', { class: 'bpx-note warn' }, '缺少 Skills：' + sk.missing.join('、') + '（点下方「安装 / 更新 Skills 与 MCP」修复）'));
      } else {
        docCard.append(h('div', { class: 'bpx-note warn' }, dr.error || (dr.tail ? String(dr.tail).slice(-400) : '体检没有返回结果')));
      }
    }
    body.append(docCard);

    // Skills / MCP / setup
    body.append(this.$card('Skills 与 MCP', 'boxplay setup · boxplay mcp',
      h('div', { class: 'bpx-kv-grid' },
        this.$kv('Skills 目录', '~/.agents/skills', 'mono'),
        this.$kv('MCP 配置', '~/.boxplay/mcp.json', 'mono'),
        this.$kv('全局 CLI', '~/.boxplay/boxplay.cjs', 'mono'),
      ),
      h('div', { class: 'bpx-note' }, 'AI 客户端（Codex / Claude Code / Cursor 等）可以直接用 MCP 调 BoxPlay；MCP 服务器启动命令：', h('code', { class: 'mono' }, 'boxplay mcp')),
      this.setupMsg ? h('div', { class: 'bpx-note ' + (/完成/.test(this.setupMsg) ? 'ok' : 'warn') }, this.setupMsg) : null,
      h('div', { class: 'bpx-acts' },
        h('button', { class: 'btn accent sm', disabled: this.setupBusy, onclick: () => this.runSetup() }, icon('download', 12), this.setupBusy ? 'setup 运行中…' : '安装 / 更新 Skills 与 MCP'),
        h('button', { class: 'btn sm', onclick: () => copyText('boxplay mcp', '已复制 boxplay mcp') }, icon('file', 12), '复制 MCP 命令'),
        h('button', { class: 'btn sm', onclick: () => copyText('~/.boxplay/mcp.json', '已复制 MCP 配置路径') }, icon('file', 12), '复制 MCP 配置路径'),
      ),
    ));

    // 导入 .boxproject
    const imp = this.importing;
    body.append(this.$card('导入 .boxproject（神岛工程文件）', 'boxplay import',
      h('div', { class: 'bpx-note' }, '把神岛 / Box3 的 .boxproject 包解析成本地工程：先列出包里的地图，勾选要导入的地图、入口地图与方块 schema，导入后自动安装依赖。'),
      imp ? h('div', { class: 'bpx-note ' + (imp.status === 'opened' || imp.status === 'done' ? 'ok' : imp.status === 'error' ? 'warn' : '') },
        '导入任务：' + (imp.status === 'opened' ? '完成并已打开' : imp.status === 'done' ? '完成' : imp.status === 'running' ? '进行中…' : '失败') + ' → ' + (imp.outDir && imp.outDir !== 'import' ? imp.outDir : ''),
        imp.lines && imp.lines.length ? h('pre', { class: 'bpx-pre mono' }, imp.lines.join('\n')) : null,
      ) : null,
      h('div', { class: 'bpx-acts' },
        h('button', { class: 'btn accent sm', onclick: () => this.pickImportFile() }, icon('upload', 12), '选择 .boxproject 并解析'),
      ),
    ));
  },

  /* ----- 云端接管 ----- */
  tabCloud(body) {
    const st = this.cb?.state;
    const widIn = h('input', { class: 'input mono', placeholder: '作品 ID，例如 4d1d66dd-16b8-418d-9872-6188f9c6bf8e', autocomplete: 'off', spellcheck: 'false' });
    const titleIn = h('input', { class: 'input', placeholder: '作品标题（选填，默认「云端作品 xxxxxxxx」）', autocomplete: 'off' });
    const tplSel = h('select', { class: 'input' },
      ...(this.templates && this.templates.length ? this.templates : [{ id: 'box3-starter', title: 'React + TypeScript（默认）' }, { id: 'box3-minimal', title: '极简 TypeScript + Vite' }]).map((t) => h('option', { value: t.id }, t.title || t.id)),
    );
    const goTakeover = () => {
      const wid = widIn.value.trim();
      if (!WORK_ID_RE.test(wid)) return toast('请输入 BoxPlay 作品 ID（形如 4d1d66dd-16b8-418d-9872-6188f9c6bf8e）', 'err');
      this.takeover(wid, titleIn.value, tplSel.value);
    };
    body.append(this.$card('接管云端作品', 'boxplay link <work-id>',
      h('div', { class: 'bpx-note' }, '接管 = 在本地新建一个工程并把它的 ', h('code', { class: 'mono' }, 'boxplay.json'), ' 关联到指定作品 ID（workId）。之后在 Studio 里构建、上传、发布，更新的都是这个云端作品，而不是新建一个。'),
      h('div', { class: 'bpx-form' },
        h('div', { class: 'field bpx-grow' }, h('label', null, '云端作品 ID'), widIn),
        h('div', { class: 'field bpx-grow' }, h('label', null, '本地工程标题'), titleIn),
        h('div', { class: 'field' }, h('label', null, '工程模板'), tplSel),
        h('div', { class: 'field bpx-field-btn' }, h('button', { class: 'btn accent', onclick: goTakeover }, icon('cloud', 13), '新建本地工程并接管')),
      ),
      h('div', { class: 'bpx-note dim' }, '作品 ID 在 BoxPlay 作品管理页（dao3.fun/works?plugin=作品ID）或发布结果里；「我的发布」记录里的作品也会自动出现在下方列表。'),
    ));

    const proj = st?.project;
    if (proj) {
      const linkIn = h('input', { class: 'input mono', placeholder: '输入要关联的云端作品 ID', autocomplete: 'off', spellcheck: 'false' });
      const cur = this.linkedWork(proj.id);
      body.append(this.$card('把当前项目关联到云端作品', 'boxplay link',
        h('div', { class: 'bpx-note' }, '当前项目：', h('b', null, proj.title || proj.name), cur ? h('span', { class: 'bpx-chip ok mono' }, '已关联 ' + cur.workId) : h('span', { class: 'bpx-chip dim' }, '尚未关联云端作品')),
        h('div', { class: 'bpx-form' },
          h('div', { class: 'field bpx-grow' }, h('label', null, '作品 ID'), linkIn),
          h('div', { class: 'field bpx-field-btn' }, h('button', { class: 'btn sm', onclick: () => { if (linkIn.value.trim()) this.linkWork(proj.id, linkIn.value, linkIn); } }, icon('check', 12), '关联到当前项目')),
        ),
      ));
    }

    // 作品列表
    const listCard = this.$card('本机的云端作品', `${this.works.length} 个 · 来自各工程 boxplay.json 与发布记录`);
    if (!this.works.length) {
      listCard.append(h('div', { class: 'bpx-empty' }, icon('cloud', 22), h('b', null, '还没有关联任何云端作品'), h('span', null, '在上面粘贴一个作品 ID 接管，或者先发布一次项目。')));
    } else {
      const list = h('div', { class: 'bpx-works' });
      for (const w of this.works) {
        const lp = w.lastPublish;
        list.append(h('div', { class: 'bpx-work' },
          h('div', { class: 'bpx-work-main' },
            h('div', { class: 'bpx-work-title' },
              h('b', null, w.title || w.workId.slice(0, 8)),
              w.projectId ? h('span', { class: 'bpx-chip ok' }, '已关联本地工程') : h('span', { class: 'bpx-chip dim' }, '仅发布记录'),
              w.projectKind === 'map' ? h('span', { class: 'bpx-chip dim' }, '神岛地图') : null,
              w.delivery ? h('span', { class: 'bpx-chip dim mono' }, 'CI · ' + (w.delivery.provider || 'ci')) : null,
            ),
            h('div', { class: 'bpx-work-id' },
              h('code', { class: 'mono' }, w.workId),
              h('button', { class: 'icon-btn', title: '复制作品 ID', onclick: () => copyText(w.workId, '已复制作品 ID') }, icon('file', 11)),
            ),
            w.description ? h('div', { class: 'bpx-work-desc' }, w.description) : null,
            h('div', { class: 'bpx-work-meta' },
              (w.tags || []).slice(0, 6).map((t) => h('span', { class: 'bpx-tag' }, '#' + t)),
              lp ? h('span', { class: 'mono' }, `最近发布 v${lp.version || '?'} · ${fmtDT(lp.at)}${lp.published ? ' · 公开' : ''}`) : null,
              w.projectTitle ? h('span', { class: 'mono' }, '工程：' + w.projectTitle) : null,
            ),
          ),
          h('div', { class: 'bpx-work-acts' },
            w.projectId ? h('button', { class: 'btn sm', onclick: () => this.cb.openProject?.(w.projectId) }, icon('folder-open', 12), '打开工程') : null,
            !w.projectId ? h('button', { class: 'btn sm accent', onclick: () => this.takeover(w.workId, w.title) }, icon('cloud', 12), '接管到本地') : null,
            h('a', { class: 'btn ghost sm', href: manageUrl(w.workId), target: '_blank', rel: 'noreferrer' }, icon('external', 12), '作品管理页'),
          ),
        ));
      }
      listCard.append(list);
    }
    body.append(listCard);
  },

  /* ----- 项目工具 ----- */
  tabTools(body) {
    const st = this.cb?.state;
    const proj = st?.project;
    if (!proj) {
      body.append(h('div', { class: 'bpx-empty big' }, icon('wrench', 24), h('b', null, '还没有打开工程'), h('span', null, '打开一个 Box3 工程后，这里提供 inspect / check --online / cover / delivery / SDK / dev 选项等全部 CLI 工具。'), h('div', { class: 'bpx-acts' }, h('button', { class: 'btn accent sm', onclick: () => this.cb.goHome?.() }, icon('folder', 12), '去项目中心'), h('button', { class: 'btn sm', onclick: () => this.switchTab('cloud') }, icon('cloud', 12), '云端接管'))));
      return;
    }
    const isMap = proj.kind === 'map';
    const linked = this.linkedWork(proj.id);
    const ins = this.inspect && this.inspect.__pid === proj.id ? this.inspect : null;

    // 头部
    body.append(this.$card(proj.title || proj.name, isMap ? '神岛地图工程 · 发布走 Studio 发布会话（内核 / 体素 / 模型 / 音乐 / UI）' : 'Box3 工程 · 内嵌 BoxPlay CLI',
      h('div', { class: 'bpx-acts' },
        linked
          ? h('span', { class: 'bpx-chip ok mono' }, '云端作品 ' + linked.workId)
          : h('span', { class: 'bpx-chip dim' }, '未关联云端作品'),
        linked ? h('button', { class: 'icon-btn', title: '复制作品 ID', onclick: () => copyText(linked.workId, '已复制作品 ID') }, icon('file', 11)) : null,
        linked ? h('a', { class: 'btn ghost sm', href: manageUrl(linked.workId), target: '_blank', rel: 'noreferrer' }, icon('external', 12), '作品管理页') : null,
        h('button', { class: 'btn ghost sm', onclick: () => { this.inspect = null; this.runInspect(); } }, icon('refresh', 12), '重新体检'),
        h('button', { class: 'btn ghost sm', onclick: () => this.cb.openPublishDialog?.() }, icon('send', 12), '发布对话框'),
      ),
      linked && linked.lastPublish ? h('div', { class: 'bpx-note dim mono' }, `最近发布 v${linked.lastPublish.version || '?'} · ${fmtDT(linked.lastPublish.at)}${linked.lastPublish.published ? ' · 公开' : ''}`) : null,
    ));

    // Inspect
    const insCard = this.$card('项目体检', 'boxplay inspect');
    if (this.inspectBusy && !ins) insCard.append(h('div', { class: 'bpx-loading' }, '正在体检工程…'));
    else if (this.inspectErr) insCard.append(h('div', { class: 'bpx-note warn' }, this.inspectErr));
    if (ins) {
      const a = ins.assets || {};
      insCard.append(
        h('div', { class: 'bpx-kv-grid' },
          this.$kv('类型 / 框架', `${ins.kind || '—'} · ${(ins.frameworks || []).join(' + ') || '—'}`, ''),
          this.$kv('包管理器 / 脚本', `${ins.packageManager || '—'} · ${ins.buildScript || '—'}`, 'mono'),
          this.$kv('入口 / 路由', `${ins.entry || '—'} · ${ins.routing || '—'}`, 'mono'),
          this.$kv('构建目录', ins.buildPath || '—', 'mono small'),
          this.$kv('标题', ins.title || '—', ''),
          this.$kv('描述', ins.description || '—', ''),
          this.$kv('标签', (ins.tags || []).join(' · ') || '—', ''),
          this.$kv('封面', ins.cover || '未设置', 'mono'),
          this.$kv('素材', `${a.images || 0} 图 · ${a.audio || 0} 音频 · ${a.videos || 0} 视频 · ${a.models || 0} 模型 · ${fmtBytes(a.bytes)}`, ''),
        ),
      );
      const diags = Array.isArray(ins.diagnostics) ? ins.diagnostics : [];
      if (diags.length) {
        const dl = h('div', { class: 'bpx-diags' });
        for (const d of diags) dl.append(h('div', { class: 'bpx-diag ' + (d.severity === 'error' ? 'err' : d.severity === 'warning' ? 'warn' : 'info') },
          h('span', { class: 'bpx-diag-sev' }, d.severity || 'info'),
          h('div', null, h('b', { class: 'mono' }, d.code || ''), ' ', h('span', null, d.message || ''), d.hint ? h('small', null, d.hint) : null),
        ));
        insCard.append(h('div', { class: 'bpx-subhead' }, '诊断'), dl);
      } else insCard.append(h('div', { class: 'bpx-note ok' }, '诊断：没有发现问题'));
      if (ins.recommendedConfig) {
        const json = JSON.stringify(ins.recommendedConfig, null, 2);
        insCard.append(h('details', { class: 'bpx-details' },
          h('summary', null, '推荐 boxplay.json（点开查看）'),
          h('div', { class: 'bpx-inline' }, h('button', { class: 'btn ghost sm', onclick: () => copyText(json, '已复制推荐配置') }, icon('file', 11), '复制')),
          h('pre', { class: 'bpx-pre mono' }, json),
        ));
      }
    } else if (!this.inspectBusy && !this.inspectErr) {
      insCard.append(h('div', { class: 'bpx-acts' }, h('button', { class: 'btn sm', onclick: () => this.runInspect() }, icon('search', 12), '运行 inspect')));
    }
    body.append(insCard);

    // 在线检查
    const onlCard = this.$card('在线权限检查', 'boxplay check dist --online',
      h('div', { class: 'bpx-acts' }, h('button', { class: 'btn sm', disabled: this.onlineBusy, onclick: () => this.runOnlineCheck() }, icon('cloud', 12), this.onlineBusy ? '正在向 BoxPlay 核对…' : '运行在线检查')),
    );
    if (this.onlineErr) onlCard.append(h('div', { class: 'bpx-note warn' }, this.onlineErr));
    if (this.online) {
      const c = this.online;
      const caps = c.capabilities || {};
      const capText = [
        'user ' + (caps.user ? '✓' : '—'), 'storage ' + (caps.storage ? '✓' : '—'),
        'leaderboards ' + (Array.isArray(caps.leaderboards) ? (caps.leaderboards.length ? caps.leaderboards.length + ' 个' : '—') : (caps.leaderboards ? '✓' : '—')),
        'multiplayer ' + (caps.multiplayer ? '✓' : '—'),
      ].join(' · ');
      onlCard.append(h('div', { class: 'bpx-kv-grid' },
        this.$kv('摘要 digest', c.digest ? String(c.digest).slice(0, 16) + '…' : '—', 'mono'),
        this.$kv('大小 / 文件数', `${fmtBytes(c.bytes)} · ${c.files ?? '—'} 个`, ''),
        this.$kv('入口', c.entry || '—', 'mono'),
        this.$kv('场景', Array.isArray(c.scenes) ? (c.scenes.length ? c.scenes.join(', ') : '无') : '—', 'mono'),
        this.$kv('平台能力', capText, 'mono'),
        this.$kv('封面', (c.metadata && c.metadata.cover) || '未设置', 'mono'),
      ));
      const diags = Array.isArray(c.diagnostics) ? c.diagnostics : [];
      if (diags.length) onlCard.append(h('div', { class: 'bpx-note' }, '诊断：' + diags.map((d) => `[${d.severity || 'info'}] ${d.code || ''} ${d.message || ''}`).join('；')));
      onlCard.append(h('details', { class: 'bpx-details' }, h('summary', null, '完整返回 JSON'), h('pre', { class: 'bpx-pre mono' }, JSON.stringify(c, null, 2).slice(0, 12000))));
    }
    body.append(onlCard);

    // SDK / 交付
    body.append(this.$card('SDK 与 CI 交付', 'boxplay sdk · sdk box3 · delivery',
      h('div', { class: 'bpx-acts' },
        h('button', { class: 'btn sm', onclick: async () => { const j = await this.cb.runAction('sdk'); if (j && j.status === 'done') { toast('@boxplay/sdk 已更新', 'ok'); this.runInspect(); } } }, icon('download', 12), '更新 SDK'),
        h('button', { class: 'btn sm', onclick: async () => { const j = await this.cb.runAction('sdk-box3'); if (j && j.status === 'done') { toast('@boxplay/box3 + sdk 已更新', 'ok'); this.runInspect(); } } }, icon('boxes', 12), '更新 SDK（含 box3）'),
      ),
      h('div', { class: 'bpx-subhead' }, '持续交付（GitHub / Gitee）'),
      h('div', { class: 'bpx-note' }, '交付配置写在 boxplay.json 的 delivery 字段（仓库 / 分支 / 工作流）。查看同步用 delivery；更换上传密钥用 rotate；不再交付用 revoke。'),
      h('div', { class: 'bpx-acts' },
        h('button', { class: 'btn sm', onclick: () => this.runDelivery('') }, icon('refresh', 12), '同步交付配置'),
        h('button', { class: 'btn sm', onclick: () => this.runDelivery('rotate') }, icon('rotate', 12), '更换上传密钥'),
        h('button', { class: 'btn sm', onclick: () => this.runDelivery('revoke') }, icon('trash', 12), '解除交付'),
      ),
    ));

    // 封面
    body.append(this.$card('作品封面', 'boxplay cover',
      h('div', { class: 'bpx-note' }, 'AI 生成 768×1024 的 WebP 封面（≤1MB），默认输出到 ', h('code', { class: 'mono' }, 'public/boxplay-cover.webp'), '。可给标题、描述、素材说明文件和最多 3 张参考图。'),
      h('div', { class: 'bpx-acts' },
        h('button', { class: 'btn accent sm', onclick: () => this.openCoverDialog() }, icon('image', 12), '生成封面…'),
      ),
    ));

    // 预览选项
    const d = this.devOpts;
    const devBox = this.$card('本机预览选项', 'boxplay dev dist …');
    const cbs = DEV_WITH.map(([id, label, hint]) => {
      const cbx = h('input', { type: 'checkbox', checked: d.with.includes(id) });
      cbx.addEventListener('change', () => { d.with = DEV_WITH.map(([k]) => k).filter((k) => (k === id ? cbx.checked : d.with.includes(k))); });
      return { id, cbx, el: h('label', { class: 'bpx-devopt', title: hint }, cbx, h('span', null, label), h('small', { class: 'mono' }, '--with ' + id)) };
    });
    const playersSel = h('select', { class: 'input' }, ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => h('option', { value: String(n), selected: d.players === n }, n + ' 人')));
    const sceneIn = h('input', { class: 'input mono', value: d.scene || '', placeholder: '场景 ID（选填，--scene）', autocomplete: 'off', spellcheck: 'false' });
    const noIns = h('input', { type: 'checkbox', checked: !!d.noInspector });
    devBox.append(
      h('div', { class: 'bpx-devopts' }, ...cbs.map((c) => c.el)),
      h('div', { class: 'bpx-form' },
        h('div', { class: 'field' }, h('label', null, '玩家数'), playersSel),
        h('div', { class: 'field bpx-grow' }, h('label', null, '场景'), sceneIn),
        h('label', { class: 'pub-check bpx-dev-chk' }, noIns, h('span', null, '关闭 inspector（--no-inspector）')),
        h('div', { class: 'field bpx-field-btn' }, h('button', { class: 'btn accent', onclick: () => {
          d.with = cbs.filter((c) => c.cbx.checked).map((c) => c.id);
          d.players = Number(playersSel.value) || 1;
          d.scene = sceneIn.value.trim();
          d.noInspector = noIns.checked;
          try { localStorage.setItem('b3.devOpts', JSON.stringify(d)); } catch { /* ignore */ }
          this.cb.runAction('dev', { with: d.with, players: d.players, scene: d.scene, noInspector: d.noInspector });
        } }, icon('play', 12), '带选项启动预览')),
      ),
      h('div', { class: 'bpx-note dim' }, '勾选 user / storage / leaderboards / multiplayer 后，dev 会连接 BoxPlay 云端平台（玩家资料、云存档、排行榜、联机），在预览里直接生效。'),
    );
    body.append(devBox);

    // 关联云端作品
    const linkIn = h('input', { class: 'input mono', placeholder: '作品 ID', autocomplete: 'off', spellcheck: 'false' });
    body.append(this.$card('关联云端作品', 'boxplay link <work-id>',
      h('div', { class: 'bpx-note' }, linked ? `当前已关联：${linked.workId}。输入新的作品 ID 可改绑。` : '输入作品 ID，把当前工程关联到这个 BoxPlay 作品（之后上传会更新它）。'),
      h('div', { class: 'bpx-form' },
        h('div', { class: 'field bpx-grow' }, h('label', null, '作品 ID'), linkIn),
        h('div', { class: 'field bpx-field-btn' }, h('button', { class: 'btn sm', onclick: () => { if (linkIn.value.trim()) this.linkWork(proj.id, linkIn.value, linkIn); } }, icon('cloud', 12), '关联')),
      ),
    ));
  },

  /* ----- 素材库 ----- */
  tabAssets(body) {
    const a = this.assets;
    const qIn = h('input', { class: 'input', placeholder: '搜索模型素材：block_knight / sword / house / dragon …', value: a.query, autocomplete: 'off', spellcheck: 'false' });
    qIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { a.query = qIn.value; this.searchAssets(true); } });
    const catSel = h('select', { class: 'input' }, ...CATEGORIES.map(([v, l]) => h('option', { value: v, selected: a.category === v }, l)));
    catSel.addEventListener('change', () => { a.category = catSel.value; this.searchAssets(true); });
    const scopeBtn = (v, label) => h('button', { class: 'bpx-seg-btn' + (a.scope === v ? ' active' : ''), onclick: () => { a.scope = v; this.searchAssets(true); } }, label);
    body.append(h('div', { class: 'bpx-assets-bar' },
      h('div', { class: 'bpx-search' }, icon('search', 13), qIn, h('button', { class: 'btn accent sm', onclick: () => { a.query = qIn.value; this.searchAssets(true); } }, '搜索')),
      h('div', { class: 'bpx-seg' }, scopeBtn('gallery', '公共素材库'), scopeBtn('mine', '我的素材')),
      catSel,
      h('span', { class: 'bpx-assets-meta mono' }, a.loading ? '搜索中…' : (a.loaded ? `共 ${a.total} 个素材 · 已显示 ${a.models.length}` : '')),
    ));
    if (a.error) body.append(h('div', { class: 'bpx-note warn' }, '素材库搜索失败：' + a.error + '（需要先登录 BoxPlay；公共素材库可匿名搜索）'));
    if (a.loaded && !a.loading && !a.models.length && !a.error) body.append(h('div', { class: 'bpx-empty' }, icon('boxes', 22), h('b', null, '没有找到匹配的素材'), h('span', null, '换个关键词，或切换「公共素材库 / 我的素材」再试。')));
    const grid = h('div', { class: 'bpx-assets' });
    for (const m of a.models) {
      const st = this.cb?.state;
      const canAdd = !!st?.project && m.canImport !== false;
      grid.append(h('article', { class: 'bpx-asset' },
        h('div', { class: 'bpx-asset-thumb' },
          m.previewUrl ? h('img', { src: m.previewUrl, alt: m.label, loading: 'lazy', referrerpolicy: 'no-referrer', onerror: (e) => { e.target.style.display = 'none'; e.target.parentElement?.classList.add('noimg'); } }) : null,
          h('span', { class: 'bpx-asset-fmt mono' }, m.format || 'voxa'),
          m.author?.official ? h('span', { class: 'bpx-asset-off' }, '官方') : null,
        ),
        h('div', { class: 'bpx-asset-body' },
          h('div', { class: 'bpx-asset-name mono' }, m.label || m.shortId || m.id.slice(0, 8)),
          h('div', { class: 'bpx-asset-chips' },
            m.category ? h('span', { class: 'bpx-chip dim' }, m.category) : null,
            m.parts ? h('span', { class: 'bpx-chip dim mono' }, m.parts + ' 部件') : null,
            m.motions?.length ? h('span', { class: 'bpx-chip dim mono' }, m.motions.length + ' 动作') : null,
          ),
          h('p', { class: 'bpx-asset-desc' }, m.description || ''),
          m.motions?.length ? h('div', { class: 'bpx-asset-motions mono' }, m.motions.join(' · ')) : null,
          h('div', { class: 'bpx-asset-foot' },
            h('span', { class: 'bpx-asset-author' }, m.author ? (m.author.official ? '官方 · ' : '') + (m.author.name || m.author.handle || '') : ''),
            h('span', { class: 'bpx-asset-acts' },
              m.modelUrl ? h('a', { class: 'btn ghost sm', href: m.modelUrl, target: '_blank', rel: 'noreferrer', title: '在 BoxPlay 模型页打开' }, icon('external', 11)) : null,
              h('button', { class: 'btn sm' + (canAdd ? ' accent' : ''), disabled: !canAdd, title: canAdd ? '以 assets add 添加到 public/assets/models/' : '先打开一个 Box3 工程', onclick: () => this.startAssetsAdd(m) }, icon('plus', 11), '添加进项目'),
            ),
          ),
        ),
      ));
    }
    body.append(grid);
    if (a.loading && a.models.length) body.append(h('div', { class: 'bpx-loading' }, '正在加载更多…'));
    if (a.nextCursor) body.append(h('div', { class: 'bpx-more' }, h('button', { class: 'btn sm', onclick: () => this.searchAssets(false) }, icon('chevron-down', 12), '加载更多')));
    body.append(h('div', { class: 'bpx-note dim' }, '素材来自 BoxPlay 素材库（boxplay assets search / add）。「添加进项目」会把 VOXA 模型转成 GLB 放到工程的 public/assets/models/ 下。'));
  },

  /* ----- 命令参考 ----- */
  tabCommands(body) {
    const ver = this.status?.version || '—';
    const wrap = h('div', { class: 'bpx-cmds' });
    for (const [cmd, desc, where] of COMMANDS) {
      wrap.append(h('div', { class: 'bpx-cmd' },
        h('code', { class: 'mono' }, 'boxplay ' + cmd),
        h('span', { class: 'bpx-cmd-desc' }, desc),
        h('span', { class: 'bpx-cmd-where' }, where),
      ));
    }
    body.append(this.$card(`CLI 命令总表 · 内嵌 v${ver}`, 'command2 全量 18 个命令及其子命令', wrap,
      h('div', { class: 'bpx-note dim' }, '所有命令都由 Studio 内嵌的 ', h('code', { class: 'mono' }, 'vendor/boxplay/boxplay.cjs'), ' 执行，不需要终端，也不依赖系统里是否装过 BoxPlay。'),
    ));
  },
};