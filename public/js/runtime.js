// 神岛地图 · 运行模式：把地图真正「跑起来」——
// 场景模型摆进地图 / 天气生效（雾、雨、雪、天空光）/ 背景音乐播放 / uiTree 界面叠加层 HUD
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { api, h, clear, toast } from './api.js';
import { icon } from './icons.js';
import { buildBoxModel, normalizeModelPivot, sanitizeModelGeometry } from './box-model.js';

const asset = (pid, rel) => `/api/projects/${pid}/asset/` + rel.split('/').map(encodeURIComponent).join('/');
const deep = (o) => JSON.parse(JSON.stringify(o ?? {}));
const fmtTime = (s) => {
  if (!isFinite(s) || s < 0) s = 0;
  const m = Math.floor(s / 60), ss = Math.floor(s % 60);
  return `${m}:${String(ss).padStart(2, '0')}`;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ==========================================================================
 * 界面 HUD 渲染（设计分辨率 1920×1080，等比缩放到容器）
 * nodes: config/uiTree.json（{ [key]: node } 或数组），pictures: /map/assets 的 pictures
 * ========================================================================== */
const HUD_FONTS = { 0: '', 1: '"Baloo 2","PingFang SC",sans-serif', 2: 'monospace', 3: 'Georgia,serif' };
const HUD_FIT = { 0: 'fill', 1: 'contain', 2: 'cover', 3: 'none', fill: 'fill', contain: 'contain', cover: 'cover', none: 'none' };
function hudEntries(nodes) {
  if (Array.isArray(nodes)) return nodes.filter(Boolean).map((n, i) => [String(n.id ?? i), n]);
  if (nodes && typeof nodes === 'object' && Array.isArray(nodes.nodes)) return nodes.nodes.filter(Boolean).map((n, i) => [String(n.id ?? i), n]);
  if (nodes && typeof nodes === 'object' && nodes.nodes && typeof nodes.nodes === 'object') return Object.entries(nodes.nodes);
  return nodes && typeof nodes === 'object' ? Object.entries(nodes) : [];
}
export function renderUiHud(container, nodes, pictures, pid, opts = {}) {
  clear(container);
  const force = !!opts.force;
  const wrap = h('div', { class: 'rt-hud-wrap' });
  const stage = h('div', { class: 'rt-stage' });
  wrap.append(stage);
  container.append(wrap);

  const entries = hudEntries(nodes);
  if (!entries.length) {
    wrap.append(h('div', { class: 'rt-hud-empty' }, opts.emptyText || '该工程没有 uiTree.json 界面数据'));
    return;
  }
  const byId = {};
  for (const [k, n] of entries) if (n) byId[String(n.id ?? k)] = n;
  const root = entries.map(([, n]) => n).find((n) => n && n.type === 0)
    || entries.map(([, n]) => n).find((n) => n && (!n.parentId || !byId[String(n.parentId)]));
  if (!root) return;
  const picSet = new Set((pictures || []).filter((p) => p && p.exists !== false).map((p) => p.file));
  // 图片解析：file / key（Box3 导入素材为 box3_image_N → imported-media 哈希文件）→ 实际 URL
  const picUrl = new Map();
  for (const p of pictures || []) {
    if (!p || p.exists === false) continue;
    const u = p.url || asset(pid, 'public/images/' + encodeURIComponent(p.file));
    if (p.file) picUrl.set(p.file, u);
    if (p.key) picUrl.set(p.key, u);
  }
  const rootRect = { x: 0, y: 0, w: 1920, h: 1080 };
  const pair = (v) => (Array.isArray(v) ? [+v[0] || 0, +v[1] || 0] : [0, 0]);

  const paint = (id, pr) => {
    const n = byId[String(id)];
    if (!n) return;
    if (n.type === 0) {
      for (const c of n.childrenIds || []) paint(c, rootRect);
      return;
    }
    const v = n.value || {};
    const vtype = v.type === 'screen' ? 'screen' : ((v.data && v.data.type) || v.type || '');
    // 分组（screen）：enable === false 的整组不显示
    if (vtype === 'screen') {
      const g = v.data || {};
      if (g.enable === false && !force) return;
      for (const c of n.childrenIds || []) paint(c, pr);
      return;
    }
    const d = v.data?.data || v.data || {};
    if (d.visible === false && !force) return;
    const pos = d.position || { offset: [0, 0], ratio: [0, 0] };
    const size = d.size || { offset: [0, 0], ratio: [0, 0] };
    const anchor = pair(d.anchor);
    const [sr0, sr1] = pair(size.ratio), [so0, so1] = pair(size.offset);
    const [pr0, pr1] = pair(pos.ratio), [po0, po1] = pair(pos.offset);
    let w = Math.max(0, pr.w * sr0 + so0);
    let hh = Math.max(0, pr.h * sr1 + so1);
    const ax = pr.x + pr.w * pr0 + po0;
    const ay = pr.y + pr.h * pr1 + po1;
    const rect = { x: ax - anchor[0] * w, y: ay - anchor[1] * hh, w, h: hh };
    const auto = String(d.autoResize ?? 0);
    const autoX = auto === '1' || auto === '3' || auto === 'XY' || auto === 'X';
    const autoY = auto === '2' || auto === '3' || auto === 'XY' || auto === 'Y';
    const st = {
      left: rect.x.toFixed(2) + 'px', top: rect.y.toFixed(2) + 'px',
      zIndex: String(d.zIndex ?? 1),
    };
    if (autoX) st.width = 'auto'; else st.width = rect.w.toFixed(2) + 'px';
    if (autoY) st.height = 'auto'; else st.height = rect.h.toFixed(2) + 'px';
    if (d.rotation) st.transform = `rotate(${d.rotation}deg)`;
    const bg = d.backgroundColor;
    if (Array.isArray(bg) && (d.backgroundOpacity ?? 0) > 0) {
      st.background = `rgba(${bg[0]},${bg[1]},${bg[2]},${Math.min(1, d.backgroundOpacity)})`;
    }
    if (d.clipsDescendants) st.overflow = 'hidden';
    const el = h('div', { class: 'rt-el', 'data-name': n.name || '', style: st });
    // 图片：picture/xxx.png → public/images/xxx.png；按 imageDisplayMode 适配（0 拉伸 / 1 等比 / 2 裁切 / 3 原尺寸）
    if (d.image) {
      const rawImg = String(d.image);
      const base = rawImg.replace(/\\/g, '/').split('/').pop();
      const src = picUrl.get(rawImg) || picUrl.get(base) || ((picSet.has(base) || !picSet.size) ? asset(pid, 'public/images/' + encodeURIComponent(base)) : '');
      if (src) {
        const fit = HUD_FIT[d.imageDisplayMode] || 'contain';
        const ist = { opacity: d.imageOpacity ?? 1, objectFit: fit };
        if (autoX) ist.width = 'auto';
        if (autoY) ist.height = 'auto';
        if (autoX && autoY) { ist.position = 'static'; ist.inset = 'auto'; ist.display = 'block'; }
        el.append(h('img', { class: 'rt-img', src, draggable: false, alt: '', style: ist }));
      }
    }
    const isInput = vtype === 'input';
    const textVal = isInput ? (d.placeholder || '') : (d.textContent == null ? '' : String(d.textContent));
    if (textVal !== '') {
      const tc = d.textColor || [255, 255, 255];
      const tx = +d.textXAlignment || 0, ty = +d.textYAlignment || 0;
      const tst = {
        color: `rgba(${tc[0]},${tc[1]},${tc[2]},${d.textOpacity ?? 1})`,
        fontSize: (d.textFontSize || 14) + 'px',
        lineHeight: String(d.textLineHeight || 1.2),
        fontFamily: HUD_FONTS[d.textFontFamily] || '',
        textAlign: tx === 1 ? 'center' : tx === 2 ? 'right' : 'left',
        alignItems: ty === 1 ? 'center' : ty === 2 ? 'flex-end' : 'flex-start',
        justifyContent: tx === 1 ? 'center' : tx === 2 ? 'flex-end' : 'flex-start',
        whiteSpace: d.autoWordWrap || d.richText ? 'pre-wrap' : 'pre',
      };
      if (d.richText) tst.whiteSpace = 'pre-wrap';
      if (d.textStrokeThickness > 0) {
        const sc = d.textStrokeColor || [0, 0, 0];
        tst.webkitTextStroke = `${d.textStrokeThickness}px rgba(${sc[0]},${sc[1]},${sc[2]},${d.textStrokeOpacity ?? 1})`;
      }
      if (isInput) tst.opacity = 0.66;
      const tEl = h('div', { class: isInput ? 'rt-text is-input' : 'rt-text', style: tst });
      tEl.textContent = textVal;
      el.append(tEl);
    }
    stage.append(el);
    for (const c of n.childrenIds || []) paint(c, rect);
  };
  for (const c of root.childrenIds || []) paint(c, rootRect);

  // 等比缩放适配容器
  const fit = () => {
    const W = wrap.clientWidth, H = wrap.clientHeight;
    if (!W || !H) return;
    const s = Math.min(W / 1920, H / 1080);
    const ox = (W - 1920 * s) / 2, oy = (H - 1080 * s) / 2;
    stage.style.transform = `translate(${ox.toFixed(2)}px, ${oy.toFixed(2)}px) scale(${s.toFixed(5)})`;
  };
  if (container._rtRo) container._rtRo.disconnect();
  const ro = new ResizeObserver(fit);
  ro.observe(wrap);
  container._rtRo = ro;
  fit();
  const t1 = setTimeout(fit, 60); const t2 = setTimeout(fit, 300);
  container._rtTimers = [t1, t2];
}

/* ==========================================================================
 * 天气预设
 * ========================================================================== */
const WEATHER_PRESETS = [
  { key: 'default', label: '导出默认' },
  { key: 'sunny', label: '晴' },
  { key: 'rain', label: '雨' },
  { key: 'snow', label: '雪' },
  { key: 'fog', label: '浓雾' },
];

function buildPresetEnv(baseEnv, preset) {
  const e = deep(baseEnv);
  e.fog = e.fog || {}; e.rain = e.rain || {}; e.snow = e.snow || {}; e.sky = e.sky || {};
  e.rain.direction = e.rain.direction || { x: 0, y: 1, z: 0 };
  e.rain.size = e.rain.size || { w: 0.5, h: 0.5 };
  e.snow.size = e.snow.size || { w: 0.3, h: 0.3 };
  if (preset === 'sunny') {
    e.sky.globalLight = 1.05;
    e.sky.skyTop = { r: 0.33, g: 0.56, b: 0.86 };
    e.sky.skyBottom = { r: 0.7, g: 0.82, b: 0.94 };
    e.fog.fogDensity = 0; e.fog.fogStartDistance = 400;
    e.fog.fogColor = { r: 0.72, g: 0.82, b: 0.92 };
    e.rain.density = 0; e.snow.density = 0;
  } else if (preset === 'rain') {
    e.sky.globalLight = 0.5;
    e.sky.skyTop = { r: 0.22, g: 0.26, b: 0.32 };
    e.sky.skyBottom = { r: 0.4, g: 0.45, b: 0.52 };
    e.fog.fogDensity = 0.0024; e.fog.fogStartDistance = 56; e.fog.maxFog = 0.85;
    e.fog.fogColor = { r: 0.36, g: 0.41, b: 0.47 };
    e.rain.density = 1.3; e.rain.speed = 1.5; e.rain.size = { w: 0.55, h: 1.0 };
    e.rain.color = { r: 0.72, g: 0.82, b: 0.96, a: 1 };
    e.rain.direction = { x: 0.12, y: 1, z: 0.05 };
    e.snow.density = 0;
  } else if (preset === 'snow') {
    e.sky.globalLight = 0.72;
    e.sky.skyTop = { r: 0.46, g: 0.53, b: 0.62 };
    e.sky.skyBottom = { r: 0.72, g: 0.76, b: 0.82 };
    e.fog.fogDensity = 0.0019; e.fog.fogStartDistance = 60; e.fog.maxFog = 0.8;
    e.fog.fogColor = { r: 0.68, g: 0.72, b: 0.78 };
    e.rain.density = 0;
    e.snow.density = 1.6; e.snow.fallSpeed = 1.15; e.snow.spinSpeed = 1;
    e.snow.size = { w: 0.36, h: 0.36 };
    e.snow.color = { r: 1, g: 1, b: 1, a: 1 };
  } else if (preset === 'fog') {
    e.sky.globalLight = 0.48;
    e.sky.skyTop = { r: 0.34, g: 0.37, b: 0.4 };
    e.sky.skyBottom = { r: 0.5, g: 0.52, b: 0.55 };
    e.fog.fogDensity = 0.0075; e.fog.fogStartDistance = 12; e.fog.maxFog = 1;
    e.fog.fogColor = { r: 0.5, g: 0.53, b: 0.56 };
    e.rain.density = 0; e.snow.density = 0;
  }
  return e;
}

// 颜色统一成 0..1 浮点（兼容导出配置里的 0..1 与 0..255 两种写法）
const col01 = (c, fallback = [0.5, 0.5, 0.5]) => {
  if (!c) return fallback;
  const m = Math.max(c.r ?? 0, c.g ?? 0, c.b ?? 0);
  const s = m > 1.001 ? 1 / 255 : 1;
  const cl = (v) => Math.max(0, Math.min(1, v));
  return [cl((c.r ?? 0) * s), cl((c.g ?? 0) * s), cl((c.b ?? 0) * s)];
};

/* ==========================================================================
 * 运行模式
 * ========================================================================== */
export const runtimeView = {
  rt: null, pid: null, title: '', assets: null, envBase: null, envActive: null, preset: 'default',
  running: false, hud: null, uiLayer: null, uiVisible: true, modelsRoot: null, models: [], entities: [], meshCache: null, modelsTotal: 0, modelsLoaded: 0, modelsVisible: true,
  loadingModels: false, layerBtn: null,
  audio: null, tracks: [], trackIdx: -1, playing: false, playlistOpen: false, playlistEl: null,
  rainPts: null, snowPts: null, rainMat: null, snowMat: null, lights: null, raf: 0, lastT: 0,
  savedCam: null, keyHandler: null, vol: 0.6,
  mapProject: false, kernelPlay: null, kernelOnMessage: null,

  isRunning() { return this.running || !!this.kernelPlay; },

  /* ------------------------------ 准备（进项目后） ------------------------------ */
  async prepare(projectData, rt) {
    this.exit(true);
    this.reset();
    this.rt = rt;
    this.pid = projectData.project.id;
    this.title = projectData.project.title || projectData.project.name || '';
    // 神岛地图项目：编辑器里同样把实体场景模型按官方实体树的位置摆进地图（所见即所得，不再缺模型）；
    // 点「运行」时仍交给内核运行页（/play/index.html）：GameRuntime 里主控玩家真正进图游玩
    this.mapProject = projectData.project.kind === 'map';
    let assets = null;
    try { assets = await api(`/api/projects/${this.pid}/map/assets`); } catch (e) { assets = null; }
    this.assets = assets || {};
    this.envBase = deep(this.assets.environment || {});
    this.tracks = (this.assets.audios || []).filter((a) => a.exists !== false);
    this.trackIdx = -1;
    // 场景模型层
    const root = new THREE.Group();
    root.name = 'rt-scene-models';
    rt.scene.add(root);
    this.modelsRoot = root;
    // 实体摆放（map/entities.json：官方实体树的 mesh/position/orientation/scale）
    this.entities = (this.assets.entities || []).filter((e) => e && e.mesh && Array.isArray(e.position));
    this.meshCache = new Map();
    this.models = (this.assets.models || []).filter((m) => m.gltf);
    this.modelsTotal = this.entities.length || this.models.length;
    this.modelsLoaded = 0;
    this.modelsVisible = true;
    this.makeLayerBtn(rt.wrap);
    this.refreshLayerBtn();
    if (this.entities.length || this.models.length) this.loadModels(); // 后台加载，不阻塞打开
  },

  reset() {
    if (this.raf) { cancelAnimationFrame(this.raf); this.raf = 0; }
    this.running = false;
    if (this.audio) { try { this.audio.pause(); } catch (e) {} this.audio = null; }
    if (this.hud) { this.hud.remove(); this.hud = null; }
    if (this.layerBtn) { this.layerBtn.remove(); this.layerBtn = null; }
    if (this.modelsRoot) {
      if (this.modelsRoot.parent) this.modelsRoot.parent.remove(this.modelsRoot);
      this.modelsRoot = null;
    }
    this.rainPts = null; this.snowPts = null; this.rainMat = null; this.snowMat = null;
    this.lights = null; this.savedCam = null;
    this.assets = null; this.envBase = null; this.envActive = null;
    this.models = []; this.entities = []; this.meshCache = null; this.modelsTotal = 0; this.modelsLoaded = 0; this.loadingModels = false;
    this.tracks = []; this.trackIdx = -1; this.playing = false; this.playlistOpen = false;
    // rt 保留到下一次 prepare 时用于清理；这里不置空以免 exit 场景恢复失效
  },

  makeLayerBtn(wrap) {
    if (!wrap) return;
    if (this.layerBtn) this.layerBtn.remove();
    const b = h('button', {
      id: 'rt-layer-btn', class: 'rt-layer-pill', title: '显示 / 隐藏地图里的场景模型（按官方实体树的真实位置摆放）',
      onclick: () => { this.modelsVisible = !this.modelsVisible; if (this.modelsRoot) this.modelsRoot.visible = this.modelsVisible; this.refreshLayerBtn(); },
    }, icon('boxes', 13), h('span', null, '场景模型 '), h('b', { id: 'rt-layer-count' }, '0 / 0'));
    wrap.append(b);
    this.layerBtn = b;
  },
  refreshLayerBtn() {
    const c = document.getElementById('rt-layer-count');
    if (c) c.textContent = this.modelsLoaded + ' / ' + this.modelsTotal;
    if (this.layerBtn) {
      // 没有场景模型的地图（如 BoxProject 纯体素地图）不显示「场景模型 0/0」胶囊
      this.layerBtn.style.display = this.modelsTotal ? '' : 'none';
      this.layerBtn.classList.toggle('off', !this.modelsVisible);
      const sp = this.layerBtn.querySelector('span');
      if (sp) sp.textContent = this.modelsVisible ? '场景模型 ' : '模型已隐藏 ';
    }
    const rt = document.getElementById('rt-toggle-models');
    if (rt) rt.classList.toggle('on', this.modelsVisible);
  },

  /* ------------------------------ 场景模型加载与摆放 ------------------------------ */
  // 实体树里有些是「藏在世界外的陈设」（y=-114514 / -343531 等），真位置保留在数据里，不渲染以免污染包围盒
  isHiddenEntity(e) {
    const [x, y, z] = e.position || [];
    if (![x, y, z].every(Number.isFinite)) return true;
    return y < -32 || x < -24 || z < -24 || x > 280 || z > 280;
  },

  // 单个模型源只解析一次：优先 .gltf；没有就解官方 .bin（231 个模型只有 .bin+.json）
  async loadModelSource(pid, mesh, modelInfo, loader) {
    if (!this.meshCache) this.meshCache = new Map();
    if (this.meshCache.has(mesh)) return this.meshCache.get(mesh);
    const p = (async () => {
      const dir = `public/models/${mesh}/${mesh}`;
      let meta = null;
      try {
        const r = await fetch(asset(pid, `${dir}.json`));
        if (r.ok) meta = await r.json();
      } catch (e) { /* 没 json 也不阻塞 */ }
      const bounds = meta?.bounds || modelInfo?.bounds || null;
      const renderBoxOffset = meta?.renderBoxOffset || null;
      if (modelInfo?.gltf) {
        try {
          const gltf = await loader.loadAsync(asset(pid, `public/models/${mesh}/${modelInfo.gltf}`));
          const obj = gltf.scene || gltf.scenes?.[0];
          if (obj) { sanitizeModelGeometry(obj); return normalizeModelPivot(obj); }
        } catch (e) { /* 掉到 .bin 分支 */ }
      }
      try {
        const r = await fetch(asset(pid, `${dir}.bin`));
        if (r.ok) {
          const obj = buildBoxModel(new Uint8Array(await r.arrayBuffer()));
          sanitizeModelGeometry(obj);
          return normalizeModelPivot(obj, { bounds, renderBoxOffset });
        }
      } catch (e) { /* 这个模型解不出来就跳过 */ }
      return null;
    })();
    this.meshCache.set(mesh, p);
    return p;
  },

  // 按实体树摆放：position（格·浮点）/ orientation（四元数）/ scale（各轴缩放，官方引擎单位）
  async loadModels() {
    if (this.loadingModels || !this.modelsRoot) return;
    this.loadingModels = true;
    const pid = this.pid, rt = this.rt, root = this.modelsRoot;
    const loader = new GLTFLoader();
    const ents = (this.entities || []).filter((e) => e && e.mesh && Array.isArray(e.position) && !this.isHiddenEntity(e));
    if (!ents.length) {
      // 没实体树的地图：退回旧的全模型展示（只在这张图拿不到摆放数据时）
      await this.loadModelsFallback(loader);
      this.loadingModels = false;
      this.refreshLayerBtn();
      return;
    }
    const byMesh = new Map();
    for (const e of ents) {
      if (!byMesh.has(e.mesh)) byMesh.set(e.mesh, []);
      byMesh.get(e.mesh).push(e);
    }
    const infoByMesh = new Map((this.assets.models || []).map((m) => [m.name, m]));
    this.modelsTotal = ents.length;
    this.modelsLoaded = 0;
    this.refreshLayerBtn();
    const meshes = [...byMesh.keys()];
    let cursor = 0;
    const worker = async () => {
      while (cursor < meshes.length && this.modelsRoot) {
        const mesh = meshes[cursor++];
        let src = null;
        try { src = await this.loadModelSource(pid, mesh, infoByMesh.get(mesh) || null, loader); } catch (e) { src = null; }
        if (!src || !this.modelsRoot) continue;
        for (const e of byMesh.get(mesh)) {
          const obj = src.clone(true);
          const pos = e.position || [0, 0, 0];
          const q = Array.isArray(e.orientation) && e.orientation.length === 4 ? e.orientation : [0, 0, 0, 1];
          const sc = Array.isArray(e.scale) ? e.scale : [1, 1, 1];
          obj.position.set(pos[0], pos[1], pos[2]);
          obj.quaternion.set(q[0], q[1], q[2], q[3]);
          obj.scale.set(Number(sc[0]) || 1, Number(sc[1]) || 1, Number(sc[2]) || 1);
          obj.visible = e.meshInvisible !== true;
          obj.userData.modelName = mesh;
          obj.userData.entityId = e.id;
          root.add(obj);
          this.modelsLoaded++;
        }
        this.refreshLayerBtn();
        await sleep(0);
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, meshes.length) }, worker));
    this.loadingModels = false;
    this.refreshLayerBtn();
    console.info(`[runtime] 场景实体已按实体树真实位置摆放：${this.modelsLoaded} / ${this.modelsTotal}（${meshes.length} 种模型）`);
  },

  // 旧兜底：无实体摆放数据时把全部 GLTF 摆在操场展示带
  async loadModelsFallback(loader) {
    const pid = this.pid, rt = this.rt, root = this.modelsRoot;
    const dims = rt.mapDims || { sx: 256, sy: 64, sz: 256 };
    const cells = rt.cells, parseK = rt.parseK;
    const topAt = (x, z) => {
      for (let y = dims.sy - 1; y >= 0; y--) if (cells && cells.has(x + ',' + y + ',' + z)) return y;
      return 7;
    };
    // 摆放：操场草坪展示带（12 列），每列间距 8.5 格、行距 5.6 格
    const COLS = 12, X0 = 131, DX = 8.6, Z0 = 183, DZ = 5.6;
    const list = this.models.slice();
    this.modelsTotal = list.length;
    this.modelsLoaded = 0;
    for (let i = 0; i < list.length; i++) {
      if (!this.modelsRoot) break;
      const m = list[i];
      const col = i % COLS, row = Math.floor(i / COLS);
      const gx = X0 + col * DX, gz = Z0 + row * DZ;
      const url = asset(pid, `public/models/${m.name}/${m.gltf}`);
      try {
        const gltf = await loader.loadAsync(url);
        if (!this.modelsRoot) break;
        const obj = gltf.scene || gltf.scenes?.[0];
        if (!obj) continue;
        obj.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(obj);
        const size = box.getSize(new THREE.Vector3());
        const rawH = Math.max(0.001, size.y);
        // 模型坐标 16 单位 = 1 格；再按观感夹到 1.1 ~ 3.2 格高
        let s = 1 / 16;
        const worldH = rawH * s;
        if (worldH > 3.2) s *= 3.2 / worldH;
        else if (worldH < 1.1) s *= Math.min(1.9, 1.1 / worldH);
        obj.scale.setScalar(s);
        obj.updateMatrixWorld(true);
        const box2 = new THREE.Box3().setFromObject(obj);
        const gxI = Math.round(gx), gzI = Math.round(gz);
        const gy = Math.max(0, topAt(gxI, gzI)) + 1;
        obj.position.set(gx - (box2.min.x + box2.max.x) / 2, gy - box2.min.y, gz - (box2.min.z + box2.max.z) / 2);
        obj.rotation.y = ((i % 5) - 2) * 0.28;
        obj.userData.modelName = m.name;
        obj.traverse((o) => {
          if (o.isMesh) {
            o.frustumCulled = true;
            if (o.material) {
              const mats = Array.isArray(o.material) ? o.material : [o.material];
              for (const mm of mats) { if (mm && 'roughness' in mm) { mm.roughness = Math.min(1, mm.roughness ?? 0.8); } }
            }
          }
        });
        root.add(obj);
        this.modelsLoaded++;
      } catch (e) {
        // 单个模型加载失败不阻塞其余
      }
      if (i % 3 === 0) { this.refreshLayerBtn(); await sleep(0); }
    }
    this.refreshLayerBtn();
  },

  /* ------------------------------ 进入 / 退出运行 ------------------------------ */
  // 内核运行：整屏 iframe 跑 /play/index.html（dao3 GameRuntime：玩家 / 脚本 / 物理 / UI / 音乐 / 天气）
  openKernelPlay(pidArg, titleArg) {
    if (this.kernelPlay) return;
    const pid = pidArg || this.pid || this._worldPid;
    const title = titleArg || this.title || '地图';
    if (!pid) { toast('没有可运行的地图项目', 'err'); return; }
    const wrap = h('div', { id: 'kernel-play', class: 'kp-overlay' },
      h('div', { class: 'kp-loading', id: 'kp-loading' },
        h('div', { class: 'kp-spin' },
          h('i'), h('i', null), h('i', null)),
        h('div', { class: 'kp-title' }, title),
        h('div', { class: 'kp-txt' }, '正在进入地图 · 启动内核运行时'),
        h('div', { class: 'kp-sub' }, '体素 · 场景模型 · 脚本 · 玩家 · 界面 · 声音'),
      ),
      h('iframe', {
        class: 'kp-frame', id: 'kp-frame', src: '/play/index.html?pid=' + encodeURIComponent(pid),
        allow: 'autoplay; fullscreen; pointer-lock', allowfullscreen: 'true',
      }),
    );
    document.body.append(wrap);
    this.kernelPlay = wrap;
    if (!this.kernelOnMessage) {
      this.kernelOnMessage = (ev) => {
        const d = ev.data || {};
        if (d.source !== 'box3-play') return;
        if (d.type === 'ready') { const l = document.getElementById('kp-loading'); if (l) l.classList.add('gone'); }
        if (d.type === 'exit') this.closeKernelPlay();
      };
      window.addEventListener('message', this.kernelOnMessage);
    }
  },
  closeKernelPlay(silent) {
    if (!this.kernelPlay) return;
    this.kernelPlay.remove();
    this.kernelPlay = null;
    this._worldPid = null;
    if (!silent) toast('已退出地图', 'ok');
  },

  // 世界启动器：不打开编辑器，直接以主控玩家进入地图内核游玩
  playWorld(pid, title) {
    this._worldPid = pid;
    this.openKernelPlay(pid, title);
  },

  /** mode='preview'：编辑器内快速预览（3D 地形 / 模型 / 界面 / 音乐 / 天气，Esc 退出）
   *  mode='play'  ：神岛地图走内核运行页（主控玩家真正进图）；其余按预览处理 */
  enter(mode) {
    if (this.running || this.kernelPlay) return;
    const act = mode === 'preview' ? 'preview' : 'play';
    // 神岛地图项目：走内核运行（主控玩家进图游玩）
    if (act === 'play' && this.mapProject && this.pid) { this.openKernelPlay(); return; }
    const rt = this.rt;
    if (!rt || !this.assets) { toast('资源尚未准备好，请稍候再试', 'err'); return; }
    this.running = true;
    this.savedCam = { pos: rt.camera.position.clone(), target: rt.controls.target.clone() };
    rt.setRunMode(true);
    if (this.mapProject) {
      // 运行机位：从校园西南侧俯瞰教学楼 / 操场 / 实体模型（楼、桌椅、门窗、自行车…）
      rt.camera.position.set(64, 56, 214);
      rt.controls.target.set(134, 14, 130);
    } else if (rt.cells && rt.cells.size) {
      // 1.12.0：Box3 导入地图按自身包围盒取景（居中俯瞰整张图）
      let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      for (const k of rt.cells.keys()) {
        const [x, y, z] = rt.parseK(k);
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
      }
      if (isFinite(minX)) {
        const cx = (minX + maxX) / 2 + 0.5, cy = (minY + maxY) / 2, cz = (minZ + maxZ) / 2 + 0.5;
        const r = Math.max(8, Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) * 0.5);
        rt.controls.target.set(cx, cy, cz);
        rt.camera.position.set(cx + r * 0.62, cy + r * 0.78, cz + r * 0.95);
      }
    }
    rt.controls.update();
    this.buildHud(rt);
    this.renderHudUi();
    this.applyPreset(this.preset || 'default', true);
    this.ensureParticles(rt);
    this.setupAudio(rt);
    this.running = true;
    this.lastT = performance.now();
    this.tick();
    toast('运行中：按 Esc 退出', 'ok');
  },

  exit(silent) {
    if (this.kernelPlay) this.closeKernelPlay(true);
    if (!this.running && !this.hud) return;
    this.running = false;
    if (this.raf) { cancelAnimationFrame(this.raf); this.raf = 0; }
    if (this.keyHandler) { window.removeEventListener('keydown', this.keyHandler); this.keyHandler = null; }
    if (this.audio) { try { this.audio.pause(); } catch (e) {} this.playing = false; }
    if (this.hud) { this.hud.remove(); this.hud = null; }
    this.uiLayer = null; this.playlistEl = null;
    if (this.rainPts) this.rainPts.visible = false;
    if (this.snowPts) this.snowPts.visible = false;
    const rt = this.rt;
    if (rt && rt.scene) {
      if (this.lights) {
        for (const { l, i } of this.lights) l.intensity = i;
      }
      rt.scene.background = new THREE.Color(0x050505);
      rt.applyWorldDefaults();
      rt.setRunMode(false);
      if (this.savedCam) {
        rt.camera.position.copy(this.savedCam.pos);
        rt.controls.target.copy(this.savedCam.target);
        rt.controls.update();
        this.savedCam = null;
      }
    }
    if (!silent) toast('已退出运行', 'ok');
  },

  /* ------------------------------ HUD 构建 ------------------------------ */
  buildHud(rt) {
    if (this.hud) this.hud.remove();
    const layer = h('div', { class: 'rt-ui-layer', id: 'rt-ui-layer' });
    const top = h('div', { class: 'rt-top' },
      h('span', { class: 'rt-badge' }, h('i', { class: 'rt-dot' }), h('span', null, '运行中 · ' + this.title)),
      h('span', { class: 'rt-sep' }),
      h('button', { class: 'rt-chip on', id: 'rt-toggle-ui', title: '显示 / 隐藏 uiTree 界面叠加层', onclick: () => this.toggleUi() }, '界面'),
      h('button', { class: 'rt-chip on', id: 'rt-toggle-models', title: '显示 / 隐藏地图里的场景模型', onclick: () => { this.modelsVisible = !this.modelsVisible; if (this.modelsRoot) this.modelsRoot.visible = this.modelsVisible; this.refreshLayerBtn(); } }, '模型'),
      h('span', { class: 'rt-sep' }),
      h('span', { class: 'rt-wlabel' }, '天气'),
      ...WEATHER_PRESETS.map((p) => h('button', {
        class: 'rt-chip' + (this.preset === p.key ? ' on' : ''), 'data-w': p.key, title: '切换天气：' + p.label,
        onclick: () => this.applyPreset(p.key),
      }, p.label)),
      h('span', { class: 'rt-grow' }),
      h('button', { class: 'rt-exit', id: 'rt-exit', onclick: () => this.exit() }, '退出 Esc'),
    );
    const audioEl = h('audio', { id: 'rt-audio', preload: 'auto' });
    const music = h('div', { class: 'rt-music', id: 'rt-music' },
      h('div', { class: 'rt-disc', id: 'rt-disc' }),
      h('div', { class: 'rt-meta' },
        h('b', { id: 'rt-track-name' }, '背景音乐'),
        h('small', { id: 'rt-track-sub' }, '—'),
      ),
      h('div', { class: 'rt-ctrl' },
        h('button', { id: 'rt-prev', title: '上一首', onclick: () => this.stepTrack(-1) }, '⏮'),
        h('button', { id: 'rt-play', title: '播放 / 暂停', onclick: () => this.togglePlay() }, '▶'),
        h('button', { id: 'rt-next', title: '下一首', onclick: () => this.stepTrack(1) }, '⏭'),
      ),
      h('input', { class: 'rt-vol', id: 'rt-vol', type: 'range', min: '0', max: '1', step: '0.01', value: String(this.vol), title: '音量', oninput: (e) => { this.vol = Number(e.target.value); if (this.audio) this.audio.volume = this.vol; } }),
      h('button', { class: 'rt-plist-btn', id: 'rt-plist-btn', title: '展开歌单（' + this.tracks.length + ' 首）', onclick: () => this.togglePlaylist() }, '歌单 ' + this.tracks.length),
    );
    const playlist = h('div', { class: 'rt-playlist hidden', id: 'rt-playlist' });
    const hud = h('div', { id: 'rt-hud' }, layer, top, music, playlist, audioEl);
    rt.wrap.append(hud);
    this.hud = hud;
    this.uiLayer = layer;
    this.audio = audioEl;
    this.audio.volume = this.vol;
    this.audio.addEventListener('ended', () => this.stepTrack(1));
    this.audio.addEventListener('play', () => { this.playing = true; this.refreshAudioUi(); });
    this.audio.addEventListener('pause', () => { this.playing = false; this.refreshAudioUi(); });
    this.audio.addEventListener('timeupdate', () => this.refreshAudioTime());
    this.audio.addEventListener('error', () => { this.playing = false; this.refreshAudioUi(); });
    this.keyHandler = (e) => {
      if (e.key === 'Escape' && this.running) { e.preventDefault(); this.exit(); }
    };
    window.addEventListener('keydown', this.keyHandler);
  },

  toggleUi() {
    this.uiVisible = !this.uiVisible;
    if (this.uiLayer) this.uiLayer.classList.toggle('hidden', !this.uiVisible);
    const b = document.getElementById('rt-toggle-ui');
    if (b) b.classList.toggle('on', this.uiVisible);
  },

  renderHudUi() {
    if (!this.uiLayer) return;
    renderUiHud(this.uiLayer, this.assets?.uiTree, this.assets?.pictures, this.pid, {
      emptyText: this.assets?.box3Import ? '这张 Box3 地图没有配置界面节点（presentation.nodes 为空）' : '',
    });
    this.uiLayer.style.display = this.uiVisible ? '' : 'none';
  },

  /* ------------------------------ 音频 ------------------------------ */
  setupAudio(rt) {
    if (!this.tracks.length) {
      const n = document.getElementById('rt-track-name'); if (n) n.textContent = '没有可用音乐';
      return;
    }
    let idx = this.trackIdx;
    if (idx < 0 || idx >= this.tracks.length) {
      idx = this.tracks.findIndex((t) => /林间校道|和煦的糖果风|满目星河/.test(t.file));
      if (idx < 0) idx = 0;
    }
    this.playTrack(idx);
  },
  playTrack(idx) {
    if (!this.tracks.length || !this.audio) return;
    idx = (idx + this.tracks.length) % this.tracks.length;
    this.trackIdx = idx;
    const t = this.tracks[idx];
    // 1.12.0：Box3 导入工程的音频带 url（imported-media 哈希文件），神岛地图走 public/audios
    this.audio.src = t.url || asset(this.pid, `public/audios/${t.file}`);
    this.audio.volume = this.vol;
    this.audio.play().then(() => { this.playing = true; this.refreshAudioUi(); }).catch(() => { this.playing = false; this.refreshAudioUi(); });
    this.refreshAudioUi();
    if (this.playlistEl) this.renderPlaylist();
  },
  togglePlay() {
    if (!this.audio) return;
    if (!this.audio.src) { this.playTrack(this.trackIdx < 0 ? 0 : this.trackIdx); return; }
    if (this.audio.paused) this.audio.play().catch(() => {});
    else this.audio.pause();
  },
  stepTrack(d) {
    if (!this.tracks.length) return;
    const cur = this.trackIdx < 0 ? 0 : this.trackIdx;
    this.playTrack(cur + d);
  },
  trackName(file) { return String(file || '').replace(/\.[^.]+$/, ''); },
  refreshAudioUi() {
    const t = this.tracks[this.trackIdx];
    const nameEl = document.getElementById('rt-track-name');
    const subEl = document.getElementById('rt-track-sub');
    const playEl = document.getElementById('rt-play');
    const disc = document.getElementById('rt-disc');
    if (nameEl) nameEl.textContent = t ? this.trackName(t.file) : '背景音乐';
    if (playEl) playEl.textContent = this.playing ? '❚❚' : '▶';
    if (disc) disc.classList.toggle('playing', this.playing);
    this.refreshAudioTime();
  },
  refreshAudioTime() {
    const subEl = document.getElementById('rt-track-sub');
    const t = this.tracks[this.trackIdx];
    if (!subEl || !this.audio) return;
    const cur = this.audio.currentTime || 0;
    const dur = this.audio.duration;
    subEl.textContent = t ? `${this.trackName(t.file)} · ${fmtTime(cur)} / ${isFinite(dur) ? fmtTime(dur) : '--:--'}` : '—';
  },
  togglePlaylist() {
    this.playlistOpen = !this.playlistOpen;
    const pl = document.getElementById('rt-playlist');
    const btn = document.getElementById('rt-plist-btn');
    if (btn) btn.classList.toggle('on', this.playlistOpen);
    if (!pl) return;
    pl.classList.toggle('hidden', !this.playlistOpen);
    if (this.playlistOpen) {
      this.playlistEl = pl;
      this.renderPlaylist();
    }
  },
  renderPlaylist() {
    const pl = this.playlistEl || document.getElementById('rt-playlist');
    if (!pl) return;
    const q = (this._plQuery || '').trim().toLowerCase();
    clear(pl);
    const search = h('input', {
      class: 'input search-input', placeholder: '搜索音乐', autocomplete: 'off', value: this._plQuery || '',
      oninput: (e) => { this._plQuery = e.target.value; this.renderPlaylist(); },
    });
    const listEl = h('div', { class: 'rt-pl-list' });
    const list = this.tracks.map((t, i) => ({ t, i })).filter(({ t }) => !q || t.file.toLowerCase().includes(q));
    if (!list.length) listEl.append(h('div', { class: 'rt-pl-empty' }, '没有匹配的音乐'));
    for (const { t, i } of list) {
      listEl.append(h('button', {
        class: 'rt-pl-item' + (i === this.trackIdx ? ' active' : ''),
        onclick: () => this.playTrack(i),
      }, h('i'), h('span', null, this.trackName(t.file))));
    }
    pl.append(h('div', { class: 'rt-pl-head' }, h('span', null, `播放列表 · ${this.tracks.length} 首`), search), listEl);
    if (this._plQuery) { const inp = pl.querySelector('input'); if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); } }
  },

  /* ------------------------------ 天气生效 ------------------------------ */
  applyPreset(key, initial) {
    this.preset = key || 'default';
    this.envActive = buildPresetEnv(this.envBase || {}, this.preset);
    this.applyEnvToScene(this.envActive);
    document.querySelectorAll('.rt-chip[data-w]').forEach((b) => b.classList.toggle('on', b.dataset.w === this.preset));
    if (!initial) {
      const p = WEATHER_PRESETS.find((x) => x.key === this.preset);
      toast('天气已切换：' + (p ? p.label : this.preset), 'ok');
    }
  },

  applyEnvToScene(env) {
    const rt = this.rt;
    if (!rt || !rt.scene) return;
    const scene = rt.scene;
    // 环境光 / 太阳光
    if (!this.lights) {
      this.lights = [];
      let dirN = 0;
      scene.traverse((o) => {
        if (o.isHemisphereLight) this.lights.push({ l: o, i: o.intensity, kind: 'hemi' });
        else if (o.isDirectionalLight) { this.lights.push({ l: o, i: o.intensity, kind: dirN === 0 ? 'sun' : 'fill' }); dirN++; }
      });
    }
    const sky = env.sky || {};
    const gl = Number.isFinite(Number(sky.globalLight)) ? Number(sky.globalLight) : 0.6;
    for (const it of this.lights) {
      if (it.kind === 'hemi') it.l.intensity = 0.55 + gl * 1.45;
      else if (it.kind === 'sun') it.l.intensity = 0.35 + gl * 2.0;
      else if (it.kind === 'fill') it.l.intensity = 0.12 + gl * 0.5;
    }
    // 天空背景
    const top = col01(sky.skyTop, [0.02, 0.02, 0.02]);
    const bgCol = new THREE.Color(top[0], top[1], top[2]);
    if (top[0] + top[1] + top[2] < 0.05) bgCol.setRGB(0.02, 0.02, 0.02);
    scene.background = bgCol;
    // 雾
    const f = env.fog || {};
    const density = Number(f.fogDensity ?? 0);
    if (density > 0) {
      const fc = col01(f.fogColor, [0, 0, 0]);
      const near = Math.max(1, Number(f.fogStartDistance ?? 64));
      const dd = Math.max(128, Number(env.drawDistance ?? 1024));
      const far = Math.max(near + 48, Math.min(dd, near + 2 / Math.max(density, 0.0005)));
      scene.fog = new THREE.Fog(new THREE.Color(fc[0], fc[1], fc[2]), near, far);
    } else {
      scene.fog = null;
    }
    // 雨 / 雪 参数
    const rain = env.rain || {}, snow = env.snow || {};
    const rainOn = Number(rain.density ?? 0) > 0;
    const snowOn = Number(snow.density ?? 0) > 0;
    if (this.rainPts) {
      this.rainPts.visible = rainOn;
      const c = col01(rain.color, [0.72, 0.82, 0.95]);
      this.rainMat.color.setRGB(c[0], c[1], c[2]);
      this.rainMat.opacity = Math.min(0.95, 0.5 + Number(rain.density ?? 1) * 0.25);
      this.rainMat.size = Math.max(1.1, Number(rain.size?.w ?? 0.5) * 2.1);
    }
    if (this.snowPts) {
      this.snowPts.visible = snowOn;
      const c = col01(snow.color, [1, 1, 1]);
      this.snowMat.color.setRGB(c[0], c[1], c[2]);
      this.snowMat.opacity = Math.min(1, 0.55 + Number(snow.density ?? 1) * 0.28);
      this.snowMat.size = Math.max(0.42, Number(snow.size?.w ?? 0.3) * 1.9);
    }
    this._rainCfg = rain; this._snowCfg = snow; this._dims = rt.mapDims || { sx: 256, sy: 64, sz: 256 };
  },

  ensureParticles(rt) {
    if (this.rainPts) { rt.scene.add(this.rainPts); rt.scene.add(this.snowPts); return; }
    const dims = rt.mapDims || { sx: 256, sy: 64, sz: 256 };
    const mkTex = (circle) => {
      const c = document.createElement('canvas'); c.width = c.height = 32;
      const g = c.getContext('2d');
      if (circle) {
        const gr = g.createRadialGradient(16, 16, 1, 16, 16, 15);
        gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.55, 'rgba(255,255,255,.85)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = gr; g.beginPath(); g.arc(16, 16, 15, 0, Math.PI * 2); g.fill();
      } else {
        const lg = g.createLinearGradient(0, 0, 0, 32);
        lg.addColorStop(0, 'rgba(255,255,255,0)'); lg.addColorStop(0.5, 'rgba(255,255,255,.95)'); lg.addColorStop(1, 'rgba(255,255,255,.25)');
        g.strokeStyle = lg; g.lineWidth = 5; g.lineCap = 'round';
        g.beginPath(); g.moveTo(16, 3); g.lineTo(16, 29); g.stroke();
      }
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
      return t;
    };
    const mkPoints = (count, tex, size) => {
      const pos = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        pos[i * 3] = Math.random() * dims.sx;
        pos[i * 3 + 1] = 9 + Math.random() * (dims.sy + 24);
        pos[i * 3 + 2] = Math.random() * dims.sz;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const m = new THREE.PointsMaterial({ size, map: tex, transparent: true, opacity: 0.8, depthWrite: false, sizeAttenuation: true });
      const p = new THREE.Points(g, m);
      p.frustumCulled = false;
      p.visible = false;
      return p;
    };
    this.rainMat = new THREE.PointsMaterial({ size: 0.8, map: mkTex(false), transparent: true, opacity: 0.8, depthWrite: false, sizeAttenuation: true, color: 0xb4cdea });
    this.snowMat = new THREE.PointsMaterial({ size: 0.55, map: mkTex(true), transparent: true, opacity: 0.9, depthWrite: false, sizeAttenuation: true, color: 0xffffff });
    this.rainPts = mkPoints(14000, this.rainMat.map, 1.1); this.rainPts.material = this.rainMat;
    this.snowPts = mkPoints(8000, this.snowMat.map, 0.55); this.snowPts.material = this.snowMat;
    rt.scene.add(this.rainPts); rt.scene.add(this.snowPts);
    this.rainPts.visible = false; this.snowPts.visible = false;
  },

  tick() {
    if (!this.running) return;
    this.raf = requestAnimationFrame(() => this.tick());
    const now = performance.now();
    const dt = Math.min(0.05, (now - (this.lastT || now)) / 1000);
    this.lastT = now;
    const dims = this._dims || { sx: 256, sy: 64, sz: 256 };
    const topY = (dims.sy || 64) + 24;
    const rain = this._rainCfg || {}, snow = this._snowCfg || {};
    if (this.rainPts && this.rainPts.visible) {
      const arr = this.rainPts.geometry.attributes.position.array;
      const sp = (Number(rain.speed ?? 1) || 1) * 46;
      const driftX = Number(rain.direction?.x ?? 0) * 18;
      const driftZ = Number(rain.direction?.z ?? 0) * 18;
      for (let i = 0; i < arr.length; i += 3) {
        arr[i + 1] -= sp * dt;
        arr[i] += driftX * dt; arr[i + 2] += driftZ * dt;
        if (arr[i + 1] < 8) { arr[i + 1] += topY; arr[i] = Math.random() * dims.sx; arr[i + 2] = Math.random() * dims.sz; }
        if (arr[i] < 0) arr[i] += dims.sx; else if (arr[i] > dims.sx) arr[i] -= dims.sx;
        if (arr[i + 2] < 0) arr[i + 2] += dims.sz; else if (arr[i + 2] > dims.sz) arr[i + 2] -= dims.sz;
      }
      this.rainPts.geometry.attributes.position.needsUpdate = true;
    }
    if (this.snowPts && this.snowPts.visible) {
      const arr = this.snowPts.geometry.attributes.position.array;
      const sp = (Number(snow.fallSpeed ?? 1) || 1) * 6.5;
      const spin = Number(snow.spinSpeed ?? 0);
      for (let i = 0; i < arr.length; i += 3) {
        arr[i + 1] -= sp * dt;
        if (spin) { arr[i] += Math.sin((now / 1000) * spin + i) * 0.6 * dt; arr[i + 2] += Math.cos((now / 1000) * spin + i * 0.7) * 0.4 * dt; }
        if (arr[i + 1] < 8) { arr[i + 1] += topY; arr[i] = Math.random() * dims.sx; arr[i + 2] = Math.random() * dims.sz; }
      }
      this.snowPts.geometry.attributes.position.needsUpdate = true;
    }
  },
};