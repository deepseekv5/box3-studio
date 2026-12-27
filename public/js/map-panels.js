// 神岛地图资源视图：音乐 / 界面 / 天气 / 模型
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { api, h, clear, toast } from './api.js';
import { icon } from './icons.js';
import { renderUiHud } from './runtime.js';

function assetUrl(pid, rel) {
  return `/api/projects/${pid}/asset/` + rel.split('/').map(encodeURIComponent).join('/');
}
function fmtSize(n) {
  if (!n) return '0 B';
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
  return (n / 1048576).toFixed(1) + ' MB';
}
function timeText(ms) {
  if (!ms) return '—';
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function panelTitle(text, sub) {
  return h('div', { class: 'mp-title' }, h('span', null, text), sub != null ? h('small', null, sub) : null);
}

/* ================================ 音乐 ================================ */

export const audioView = {
  el: null, pid: null, assets: null, tracks: [], current: -1, query: '', ambientEl: null,

  async mount(projectData) {
    this.pid = projectData.project.id;
    this.el = document.getElementById('view-audio');
    this.assets = await api(`/api/projects/${this.pid}/map/assets`).catch(() => null);
    this.tracks = this.assets?.audios || [];
    this.current = -1;
    this.render();
  },
  show() { /* 播放由用户控制 */ },
  hide() { const a = document.getElementById('mp-audio-el'); if (a) a.pause(); },

  render() {
    clear(this.el);
    const root = h('div', { class: 'mp-body mp-audio' });

    // 左：曲目列表
    const listEl = h('div', { class: 'mp-tracks' });
    const searchIn = h('input', {
      class: 'input search-input', placeholder: '搜索音乐', autocomplete: 'off',
      oninput: (e) => { this.query = e.target.value.trim().toLowerCase(); this.renderTracks(listEl); },
    });
    const playable = this.tracks.filter((t) => t.exists).length;
    const left = h('div', { class: 'mp-panel mp-left' },
      panelTitle('音乐', `${playable} 首可播放 / 共 ${this.tracks.length}`),
      searchIn,
      listEl,
    );

    // 中：播放器 + 环境音效
    const stage = h('div', { class: 'mp-stage mp-audio-stage' });
    this.stageEl = stage;

    root.append(left, stage);
    this.el.append(root);
    this.renderTracks(listEl);
    this.renderStage();
  },

  renderTracks(listEl) {
    clear(listEl);
    const q = this.query;
    const list = this.tracks.map((t, i) => ({ t, i })).filter(({ t }) => !q || t.file.toLowerCase().includes(q));
    if (!list.length) { listEl.append(h('div', { class: 'mp-empty' }, '没有匹配的音乐')); return; }
    for (const { t, i } of list) {
      const name = String(t.label || t.file).replace(/\.[^.]+$/, '');
      listEl.append(h('button', {
        class: 'mp-track' + (i === this.current ? ' active' : '') + (t.exists ? '' : ' missing'),
        title: t.key ? `${t.label || t.file} · ${t.key}` : (t.label || t.file),
        onclick: () => this.play(i),
      },
        h('span', { class: 'mp-ico' }, icon('play', 11)),
        h('span', { class: 'mp-track-text' }, h('b', null, name), h('small', null, `${t.exists ? fmtSize(t.size) : '文件缺失'}${t.key ? ' · ' + t.key : ''}`)),
      ));
    }
  },

  renderStage() {
    const st = this.stageEl;
    if (!st) return;
    clear(st);
    const t = this.tracks[this.current];
    const card = h('div', { class: 'mp-player' },
      h('div', { class: 'mp-player-art' + (t ? ' on' : '') },
        h('div', { class: 'mp-disc' }),
        h('div', { class: 'mp-bars' }, ...[0, 1, 2, 3, 4, 5, 6].map((i) => h('i', { style: { animationDelay: (i * 0.11) + 's' } }))),
      ),
      h('div', { class: 'mp-player-meta' },
        h('div', { class: 'mp-player-name' }, t ? String(t.label || t.file).replace(/\.[^.]+$/, '') : '选择左侧音乐开始播放'),
        h('div', { class: 'mp-player-sub' }, t ? `${t.label || t.file}${t.key ? ' · ' + t.key : ''} · ${fmtSize(t.size)}${t.exists ? '' : ' · 缺少该文件'}` : '共 ' + this.tracks.length + ' 首 · 支持 上一首 / 下一首'),
      ),
      h('div', { class: 'mp-player-ctrl' },
        h('button', { class: 'icon-btn', title: '上一首', onclick: () => this.step(-1) }, icon('chevron-right', 13, 'rotate-180')),
        h('button', { class: 'btn sm accent', onclick: () => this.togglePlay(), title: '播放 / 暂停' }, icon('play', 12), h('span', { id: 'mp-audio-toggle' }, '播放')),
        h('button', { class: 'icon-btn', title: '下一首', onclick: () => this.step(1) }, icon('chevron-right', 13)),
        h('label', { class: 'mp-loop' }, h('input', { type: 'checkbox', onchange: (e) => { const a = document.getElementById('mp-audio-el'); if (a) a.loop = e.target.checked; } }), h('span', null, '循环')),
      ),
      h('audio', { id: 'mp-audio-el', class: 'mp-audio-el', controls: true, preload: 'metadata', onended: () => { const a = document.getElementById('mp-audio-el'); if (a && !a.loop) this.step(1); }, onplay: () => this.setToggleLabel(true), onpause: () => this.setToggleLabel(false) }),
    );
    st.append(card);

    // 环境音效（ambientSound）
    const amb = this.assets?.ambientSound || {};
    const labels = { ambient: '环境底噪', breakVoxel: '破坏方块', placeVoxel: '放置方块', playerJoin: '玩家加入', playerLeave: '玩家离开', jump: '跳跃', doubleJump: '二段跳', land: '落地', enterWater: '入水', swim: '游泳', leaveWater: '出水' };
    const slots = Object.entries(amb).filter(([, v]) => v && typeof v === 'object');
    const ambGrid = h('div', { class: 'mp-amb-grid' });
    for (const [key, v] of slots) {
      const sample = v.sample ? String(v.sample).split('/').pop() : '';
      ambGrid.append(h('button', {
        class: 'mp-amb' + (sample ? '' : ' off'), disabled: !sample,
        onclick: () => sample && this.playSample(sample),
      },
        h('div', { class: 'mp-amb-name' }, labels[key] || key),
        h('div', { class: 'mp-amb-sub' }, sample || '未绑定音效'),
        h('div', { class: 'mp-amb-num' }, `gain ${v.gain ?? 1} · pitch ${v.pitch ?? 1}${v.radius != null ? ` · 半径 ${v.radius}` : ''}`),
      ));
    }
    st.append(h('div', { class: 'mp-section-title' }, '环境音效', h('small', null, 'config/ambientSound.json')),
      slots.length ? ambGrid : h('div', { class: 'mp-empty' }, '没有环境音效配置'));

    if (t && t.exists) {
      const a = document.getElementById('mp-audio-el');
      a.src = t.url || assetUrl(this.pid, `public/audios/${t.file}`);
      a.play().catch(() => {});
    }
  },

  setToggleLabel(playing) { const el = document.getElementById('mp-audio-toggle'); if (el) el.textContent = playing ? '暂停' : '播放'; },
  togglePlay() {
    const a = document.getElementById('mp-audio-el');
    if (!a) return;
    if (this.current < 0) { this.play(0); return; }
    if (!a.src) { toast('该音乐文件在导出包里缺失', 'err'); return; }
    if (a.paused) a.play().catch(() => {}); else a.pause();
  },
  step(d) {
    if (!this.tracks.length) return;
    let i = this.current;
    for (let n = 0; n < this.tracks.length; n++) {
      i = (i + d + this.tracks.length) % this.tracks.length;
      if (this.tracks[i].exists) break;
    }
    this.play(i);
  },
  play(i) {
    this.current = i;
    const listEl = this.el?.querySelector('.mp-tracks');
    if (listEl) this.renderTracks(listEl);
    this.renderStage();
  },
  playSample(file) {
    if (!file) return;
    const key = String(file);
    const amb = this.assets?.audios?.find((x) => x.file === key || x.label === key || x.key === key);
    if (!amb || !amb.exists) { toast('音效文件不存在：' + file, 'err'); return; }
    if (!this.ambientEl) { this.ambientEl = new Audio(); }
    this.ambientEl.src = amb.url || assetUrl(this.pid, `public/audios/${amb.file}`);
    this.ambientEl.play().catch(() => {});
  },
};

/* ================================ 界面 ================================ */

export const uiView = {
  el: null, pid: null, assets: null, nodes: null, flat: [], selected: null, query: '', pictures: [], lightbox: null,

  async mount(projectData) {
    this.pid = projectData.project.id;
    this.el = document.getElementById('view-ui');
    this.assets = await api(`/api/projects/${this.pid}/map/assets`).catch(() => null);
    this.nodes = this.assets?.uiTree || {};
    this.pictures = this.assets?.pictures || [];
    this.flat = this.buildFlat();
    this.selected = this.flat.length ? this.flat[0].id : null;
    this.render();
  },
  show() { hideLightbox(); },
  hide() { hideLightbox(); },

  buildFlat() {
    const nodes = this.nodes || {};
    const roots = [];
    for (const [id, n] of Object.entries(nodes)) {
      if (!n.parentId || !nodes[n.parentId]) roots.push(id);
    }
    const out = [];
    const seen = new Set();
    const walk = (id, depth) => {
      if (seen.has(id)) return;
      seen.add(id);
      const n = nodes[id];
      if (!n) return;
      out.push({ id, depth, node: n });
      for (const c of n.childrenIds || []) walk(c, depth + 1);
    };
    roots.sort((a, b) => (nodes[a].type === 0 ? -1 : 0) - (nodes[b].type === 0 ? -1 : 0) || String(nodes[a].name).localeCompare(String(nodes[b].name), 'zh-Hans-CN'));
    for (const r of roots) walk(r, 0);
    for (const id of Object.keys(nodes)) if (!seen.has(id)) walk(id, 0);
    return out;
  },

  render() {
    clear(this.el);
    const root = h('div', { class: 'mp-body mp-ui' });
    const listEl = h('div', { class: 'mp-tracks' });
    const left = h('div', { class: 'mp-panel mp-left' },
      panelTitle('界面节点', `${this.flat.length} 个`),
      h('input', {
        class: 'input search-input', placeholder: '搜索节点名称', autocomplete: 'off',
        oninput: (e) => { this.query = e.target.value.trim().toLowerCase(); this.renderTree(listEl); },
      }),
      listEl,
    );
    const mainEl = h('div', { class: 'mp-stage mp-ui-stage', id: 'mp-ui-detail' });
    this.mainEl = mainEl;
    root.append(left, mainEl);
    this.el.append(root);
    this.renderTree(listEl);
    this.renderDetail();
  },

  renderTree(listEl) {
    clear(listEl);
    if (!this.flat.length) { listEl.append(h('div', { class: 'mp-empty' }, this.assets?.box3Import ? '该地图没有自定义界面节点（presentation.nodes 为空）' : '该工程没有 uiTree.json')); return; }
    const q = this.query;
    for (const item of this.flat) {
      const n = item.node;
      if (q && !String(n.name || '').toLowerCase().includes(q)) continue;
      listEl.append(h('button', {
        class: 'mp-track mp-node' + (item.id === this.selected ? ' active' : '') + (n.type === 0 ? ' root' : ''),
        title: `${n.name} · #${item.id}`,
        onclick: () => { this.selected = item.id; this.renderTree(listEl); this.renderDetail(); },
      },
        h('span', { class: 'mp-node-indent', style: { width: (item.depth * 12) + 'px' } }),
        h('span', { class: 'mp-ico' }, icon(n.type === 0 ? 'layers' : 'dot', 10)),
        h('span', { class: 'mp-track-text' }, h('b', null, n.name || '(未命名)'), h('small', null, `${n.type === 0 ? '根节点' : '节点'} · #${item.id}`)),
      ));
    }
  },

  renderDetail() {
    const host = this.mainEl;
    if (!host) return;
    clear(host);
    const n = this.nodes?.[this.selected];
    if (!n) { host.append(h('div', { class: 'mp-empty' }, '选择左侧节点查看属性')); return; }
    const d = n?.value?.data?.data || {};
    const off = (p) => Array.isArray(p?.offset) ? p.offset : null;
    const pos = off(d.position), size = off(d.size), anchor = d.anchor || null;
    const bg = Array.isArray(d.backgroundColor) ? d.backgroundColor : null;
    const bgCss = bg ? `rgb(${bg[0]},${bg[1]},${bg[2]})` : 'transparent';
    const prop = (k, v, swatch) => h('div', { class: 'mp-prop' },
      h('span', { class: 'k' }, k),
      h('span', { class: 'v' }, swatch ? h('i', { class: 'mp-swatch', style: { background: swatch } }) : null, String(v)),
    );
    const kindName = { text: '文本', image: '图片', input: '输入框', scrollBox: '滚动框', box: '容器' }[n?.value?.data?.type] || (n.type === 0 ? '根节点' : '节点');
    const rng = (c) => c ? `${c.ratio?.[0] ?? 0} / ${c.ratio?.[1] ?? 0} + (${c.offset?.[0] ?? 0}, ${c.offset?.[1] ?? 0})` : '—';
    const alignX = ['左', '中', '右'][d.textXAlignment ?? 0] || '—';
    const alignY = ['上', '中', '下'][d.textYAlignment ?? 0] || '—';
    const autoTxt = ['不自动', '宽自适应', '高自适应', '宽高自适应'][d.autoResize ?? 0] || '—';
    const fitTxt = ['拉伸填充', '等比完整', '等比裁切', '原尺寸'][d.imageDisplayMode ?? 0] || '—';
    const isScreen = n?.value?.type === 'screen';
    const props = h('div', { class: 'mp-props' },
      prop('名称', n.name || '—'),
      prop('类型', n.type === 0 ? '根节点 (0)' : `${kindName} (${n.value?.data?.type || n.value?.type || 'element'})`),
      prop('ID', n.id),
      prop('子节点', (n.childrenIds || []).length),
      prop('可见', isScreen ? (n.value?.data?.enable === false ? '整屏关闭' : '整屏启用') : (d.visible === false ? '隐藏' : '显示')),
      prop('位置', pos ? rng(d.position) : '—', null),
      prop('尺寸', size ? rng(d.size) : '—', null),
      prop('锚点', anchor ? `${anchor[0]}, ${anchor[1]}` : '—'),
      prop('层级 Z', d.zIndex ?? '—'),
      prop('背景', bg ? `rgb(${bg[0]},${bg[1]},${bg[2]}) · 不透明度 ${d.backgroundOpacity ?? 0}` : '透明度 0', bg ? bgCss : null),
      ...(isScreen ? [prop('布局', d.layout?.type || '—')] : []),
      ...('textFontSize' in d ? [
        prop('文本', d.textContent === '' ? '（空）' : String(d.textContent ?? '—')),
        prop('字体', `${d.textFontSize ?? 14}px · 行高 ${d.textLineHeight ?? 1.2} · ${d.textFontFamily ? '字体 ' + d.textFontFamily : '默认字体'}`),
        prop('对齐', `${alignX} · ${alignY}` + (d.autoWordWrap ? ' · 自动换行' : '')),
        prop('自适应', autoTxt),
      ] : []),
      ...('placeholder' in d ? [prop('占位符', d.placeholder || '—')] : []),
      ...('image' in d ? [
        prop('图片', d.image || '（未设置）'),
        prop('图片适配', fitTxt + ` · 不透明度 ${d.imageOpacity ?? 1}`),
      ] : []),
    );
    const hudPrev = h('div', { class: 'mp-hud-preview', title: '运行态界面预览（1920×1080 等比缩放）' });
    renderUiHud(hudPrev, this.nodes, this.pictures, this.pid);
    host.append(
      h('div', { class: 'mp-detail-head' }, h('b', null, n.name || '(未命名)'), h('span', { class: 'chip' }, n.type === 0 ? '根节点' : `节点 #${n.id}`)),
      h('div', { class: 'mp-section-title' }, '界面预览', h('small', null, '运行态 HUD · 叠加在画面上的真实界面')),
      hudPrev,
      props,
      h('div', { class: 'mp-section-title' }, '节点数据', h('small', null, 'value.data.data')),
      h('pre', { class: 'mp-json' }, JSON.stringify(d, null, 2)),
    );
    // 图片素材
    if (this.pictures.length) {
      const grid = h('div', { class: 'mp-pics' });
      for (const p of this.pictures) {
        if (!p.exists) continue;
        const url = p.url || assetUrl(this.pid, `public/images/${p.file}`);
        grid.append(h('button', { class: 'mp-pic', title: p.file, onclick: () => this.openLightbox(url, p.file) },
          h('div', { class: 'mp-pic-img' }, h('img', { src: url, loading: 'lazy', alt: p.file })),
          h('div', { class: 'mp-pic-name' }, p.file),
        ));
      }
      host.append(h('div', { class: 'mp-section-title' }, '图片素材', h('small', null, `config/pictureAssets.json · ${this.pictures.length} 张`)), grid);
    }
  },

  openLightbox(url, name) {
    hideLightbox();
    const el = h('div', { class: 'mp-lightbox', onclick: (e) => { if (e.target === el) hideLightbox(); } },
      h('div', { class: 'mp-lightbox-inner' },
        h('img', { src: url, alt: name }),
        h('div', { class: 'mp-lightbox-cap' }, name, h('button', { class: 'icon-btn', onclick: hideLightbox }, icon('x', 12))),
      ),
    );
    document.body.append(el);
    this.lightbox = el;
  },
};

function hideLightbox() {
  document.querySelectorAll('.mp-lightbox').forEach((el) => el.remove());
}

/* ================================ 天气 ================================ */

const EFFECTS = [
  { key: 'fog', label: '雾', icon: 'layers' },
  { key: 'rain', label: '雨', icon: 'chevron-down' },
  { key: 'snow', label: '雪', icon: 'dot' },
  { key: 'sky', label: '天空 / 光照', icon: 'target' },
  { key: 'general', label: '视距', icon: 'eye' },
];

export const weatherView = {
  el: null, pid: null, assets: null, env: null, original: null, sel: 'fog',
  renderer: null, scene: null, camera: null, controls: null, rainPts: null, snowPts: null, sun: null, hemi: null,
  raf: 0, running: false, saveTimer: null, dirty: false, built: false,

  async mount(projectData) {
    this.pid = projectData.project.id;
    this.el = document.getElementById('view-weather');
    this.assets = await api(`/api/projects/${this.pid}/map/assets`).catch(() => null);
    this.env = JSON.parse(JSON.stringify(this.assets?.environment || {}));
    this.original = JSON.stringify(this.env);
    this.sel = 'fog';
    this.built = false;
    this.render();
  },
  show() {
    if (!this.el) return;
    this.running = true;
    this.render();
    if (!this.built) this.initPreview();
    this.loop();
  },
  hide() { this.running = false; cancelAnimationFrame(this.raf); if (this.dirty) this.save(true); },

  render() {
    clear(this.el);
    const root = h('div', { class: 'mp-body mp-weather' });
    // 左：效果列表
    const leftList = h('div', { class: 'mp-tracks' });
    for (const ef of EFFECTS) {
      leftList.append(h('button', {
        class: 'mp-track' + (ef.key === this.sel ? ' active' : ''),
        onclick: () => { this.sel = ef.key; this.render(); },
      },
        h('span', { class: 'mp-ico' }, icon(ef.icon, 11)),
        h('span', { class: 'mp-track-text' }, h('b', null, ef.label), h('small', null, this.effectStatus(ef.key))),
      ));
    }
    const left = h('div', { class: 'mp-panel mp-left' },
      panelTitle('天气', this.assets?.box3Import ? 'src/scene/maps/' + this.assets.mapId + ' · config.json + presentation.json' : 'config/environment.json'), leftList,
      h('div', { class: 'mp-weather-foot' },
        h('button', { class: 'btn sm ghost', onclick: () => { this.env = JSON.parse(this.original); this.applyPreview(); this.markDirty(); this.render(); } }, '恢复导出值'),
      ),
    );
    // 中：3D 预览
    const wrap = h('div', { class: 'mp-stage mp-weather-stage' },
      h('div', { class: 'mp-weather-canvas-wrap', id: 'mp-weather-canvas-wrap' }),
      h('div', { class: 'mp-weather-badge', id: 'mp-weather-badge' }, '实时预览'),
    );
    // 右：参数
    const right = h('div', { class: 'mp-panel mp-right', id: 'mp-weather-params' });
    root.append(left, wrap, right);
    this.el.append(root);
    this.renderParams();
    if (this.running) { this.built = false; this.initPreview(); }
  },

  effectStatus(key) {
    const e = this.env || {};
    if (key === 'fog') return (e.fog?.fogDensity ?? 0) > 0 ? `密度 ${Number(e.fog.fogDensity).toFixed(4)}` : '关闭';
    if (key === 'rain') return (e.rain?.density ?? 0) > 0 ? `强度 ${e.rain.density}` : '未开启';
    if (key === 'snow') return ((e.snow?.density ?? 0) > 0 && ((e.snow?.size?.w ?? 0) > 0 || (e.snow?.spinSpeed ?? 0) > 0)) ? `强度 ${e.snow.density}` : '未开启';
    if (key === 'sky') return `全局光 ${e.sky?.globalLight ?? '—'}`;
    return `${e.drawDistance ?? '—'}`;
  },

  renderParams() {
    const host = document.getElementById('mp-weather-params');
    if (!host) return;
    clear(host);
    const ef = EFFECTS.find((x) => x.key === this.sel);
    host.append(panelTitle(ef?.label || '', '参数'));
    const list = h('div', { class: 'mp-params' });
    const num = (label, obj, key, step, min, max) => {
      if (!obj) return;
      list.append(h('div', { class: 'mp-param' },
        h('label', null, label),
        h('input', {
          class: 'input', type: 'number', value: obj[key] ?? 0, step: step ?? 0.01, min, max,
          oninput: (e) => { const v = Number(e.target.value); if (!Number.isNaN(v)) { obj[key] = v; this.applyPreview(); this.markDirty(); this.refreshBadge(); } },
        }),
      ));
    };
    const colorRow = (label, obj) => {
      if (!obj) return;
      const scale = Math.max(obj.r || 0, obj.g || 0, obj.b || 0) <= 1 ? 1 : 255;
      const toHex = () => '#' + [obj.r, obj.g, obj.b].map((v) => Math.round(Math.max(0, Math.min(255, (v || 0) * (scale === 1 ? 255 : 1)))).toString(16).padStart(2, '0')).join('');
      const inp = h('input', { type: 'color', value: toHex(), oninput: (e) => {
        const hex = e.target.value;
        obj.r = parseInt(hex.slice(1, 3), 16) / scale;
        obj.g = parseInt(hex.slice(3, 5), 16) / scale;
        obj.b = parseInt(hex.slice(5, 7), 16) / scale;
        this.applyPreview(); this.markDirty();
      } });
      list.append(h('div', { class: 'mp-param' }, h('label', null, label), inp));
    };
    const e = this.env || {};
    if (this.sel === 'fog') {
      colorRow('雾颜色', e.fog?.fogColor);
      num('雾密度', e.fog, 'fogDensity', 0.0001, 0, 0.2);
      num('起始距离', e.fog, 'fogStartDistance', 1, 0, 4096);
      num('最大雾量', e.fog, 'maxFog', 0.05, 0, 1);
      num('高度衰减', e.fog, 'fogHeightFalloff', 0.01, 0, 10);
      num('高度偏移', e.fog, 'fogHeightOffset', 1, -512, 512);
    } else if (this.sel === 'rain') {
      colorRow('雨颜色', e.rain?.color);
      num('密度', e.rain, 'density', 0.05, 0, 5);
      num('速度', e.rain, 'speed', 0.1, 0, 10);
      num('宽度', e.rain?.size, 'w', 0.05, 0, 10);
      num('高度', e.rain?.size, 'h', 0.05, 0, 10);
      num('扰动', e.rain, 'interference', 0.01, 0, 5);
      num('方向 Y', e.rain?.direction, 'y', 0.1, -10, 10);
    } else if (this.sel === 'snow') {
      colorRow('雪颜色', e.snow?.color);
      num('密度', e.snow, 'density', 0.05, 0, 5);
      num('下落速度', e.snow, 'fallSpeed', 0.1, 0, 10);
      num('旋转速度', e.snow, 'spinSpeed', 0.1, 0, 10);
      num('宽度', e.snow?.size, 'w', 0.05, 0, 10);
      num('高度', e.snow?.size, 'h', 0.05, 0, 10);
    } else if (this.sel === 'sky') {
      colorRow('天空顶', e.sky?.skyTop);
      colorRow('天空侧', e.sky?.skyFront);
      colorRow('阳光色', e.sky?.sunColor);
      num('全局光', e.sky, 'globalLight', 0.05, 0, 3);
      num('Gamma', e.sky, 'gamma', 0.05, 0.1, 5);
      num('太阳相位', e.sky, 'sunPhase', 0.05, 0, 1);
      num('月相', e.sky, 'lunarPhase', 1, 0, 10);
      num('天空类型', e.sky, 'skyType', 1, 0, 10);
    } else {
      num('视距 drawDistance', e, 'drawDistance', 32, 64, 4096);
    }
    host.append(list, h('div', { class: 'mp-param-note' }, this.assets?.box3Import ? '修改会实时预览，并自动写回 Box3 地图的 config.json（environment）与 presentation.json（weather）' : '修改会实时预览，并自动保存回 config/environment.json'));
  },

  refreshBadge() {
    const b = document.getElementById('mp-weather-badge');
    if (b) b.textContent = this.dirty ? '实时预览 · 未保存' : '实时预览 · 已保存';
  },

  markDirty() {
    if (!this.dirty) { this.dirty = true; this.refreshBadge(); }
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.save(false), 700);
  },
  async save(silent) {
    clearTimeout(this.saveTimer);
    if (!this.dirty) return;
    try {
      if (this.assets?.box3Import) {
        await api(`/api/projects/${this.pid}/box3-map/weather`, { method: 'POST', body: { env: this.env } });
        this.dirty = false;
        this.refreshBadge();
        if (!silent) toast('已保存回 Box3 地图配置（config.json / presentation.json）', 'ok');
        this.assets = await api(`/api/projects/${this.pid}/map/assets`).catch(() => this.assets);
        return;
      }
      await api(`/api/projects/${this.pid}/file`, { method: 'PUT', body: { path: 'config/environment.json', content: JSON.stringify(this.env, null, 2) } });
      this.dirty = false;
      this.refreshBadge();
      if (!silent) toast('已保存天气配置 environment.json', 'ok');
    } catch (e) { toast('保存失败：' + e.message, 'err'); }
  },

  /* -------------------------- 3D 实时预览 -------------------------- */
  initPreview() {
    const wrap = document.getElementById('mp-weather-canvas-wrap');
    if (!wrap) return;
    clear(wrap);
    const canvas = document.createElement('canvas');
    canvas.style.width = '100%'; canvas.style.height = '100%'; canvas.style.display = 'block';
    wrap.append(canvas);
    if (this.renderer) { this.renderer.dispose(); this.renderer = null; }
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 900);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.target.set(0, 4, 0);
    this.camera.position.set(26, 22, 30);
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.minDistance = 6;
    this.controls.maxDistance = 120;

    this.hemi = new THREE.HemisphereLight(0xf2f4ff, 0x445566, 1.2);
    this.sun = new THREE.DirectionalLight(0xffffff, 1.4);
    this.sun.position.set(20, 30, 12);
    this.scene.add(this.hemi, this.sun);

    // 迷你地形：草地 + 几栋楼 + 树
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    const ground = new THREE.InstancedMesh(geo, mat, 34 * 34);
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    let k = 0;
    for (let x = -17; x < 17; x++) for (let z = -17; z < 17; z++) {
      let hgt = 1;
      if (x > 5 && x < 11 && z > 3 && z < 9) hgt = 5 + Math.round(Math.sin(x * 1.3) * 1.2 + 2);
      if (x > 9 && x < 13 && z > 3 && z < 7) hgt = 9;
      if (z < -14 && x > -10 && x < 10) hgt = 7 + Math.round(Math.cos((x + 1) * 1.1) * 1.6); // 树墙
      dummy.position.set(x + 0.5, hgt / 2 - 0.01, z + 0.5);
      dummy.scale.set(1, hgt, 1);
      dummy.updateMatrix();
      ground.setMatrixAt(k, dummy.matrix);
      const c = hgt >= 5 ? (x > 9 ? 0xc8975a : 0xd7b07a) : (hgt >= 2 ? 0x4e7a3a : (Math.abs(x + z) % 3 === 0 ? 0x5d8a42 : 0x52803c));
      col.setHex(c);
      ground.setColorAt(k, col);
      k++;
    }
    ground.count = k;
    ground.instanceMatrix.needsUpdate = true;
    if (ground.instanceColor) ground.instanceColor.needsUpdate = true;
    this.scene.add(ground);
    const grid = new THREE.GridHelper(34, 34, 0x2a2a2a, 0x1a1a1a);
    grid.position.y = -0.02;
    this.scene.add(grid);

    // 雨 / 雪粒子
    const mkPoints = (n, size, hex) => {
      const pos = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { pos[i * 3] = (Math.random() - 0.5) * 56; pos[i * 3 + 1] = Math.random() * 32; pos[i * 3 + 2] = (Math.random() - 0.5) * 56; }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const m = new THREE.PointsMaterial({ color: hex, size, transparent: true, opacity: 0.85, depthWrite: false });
      const p = new THREE.Points(g, m);
      p.frustumCulled = false;
      return p;
    };
    this.rainPts = mkPoints(1400, 0.22, 0xbfd8ff);
    this.snowPts = mkPoints(700, 0.3, 0xffffff);
    this.scene.add(this.rainPts, this.snowPts);

    new ResizeObserver(() => this.resize()).observe(wrap);
    this.built = true;
    this.resize();
    this.applyPreview();
    this.refreshBadge();
    this._lastT = performance.now();
  },
  resize() {
    if (!this.renderer || !this.camera) return;
    const wrap = document.getElementById('mp-weather-canvas-wrap');
    if (!wrap) return;
    const w = Math.max(1, wrap.clientWidth), hh = Math.max(1, wrap.clientHeight);
    this.renderer.setSize(w, hh, false);
    this.camera.aspect = w / hh;
    this.camera.updateProjectionMatrix();
  },
  c255(c) {
    if (!c) return 0;
    const scale = Math.max(c.r || 0, c.g || 0, c.b || 0) <= 1 ? 255 : 1;
    return Math.round(Math.max(0, Math.min(255, (c.r || 0) * scale)));
  },
  cssColor(c) {
    if (!c) return [0, 0, 0];
    const scale = Math.max(c.r || 0, c.g || 0, c.b || 0) <= 1 ? 255 : 1;
    return [Math.round(Math.max(0, Math.min(255, (c.r || 0) * scale))), Math.round(Math.max(0, Math.min(255, (c.g || 0) * scale))), Math.round(Math.max(0, Math.min(255, (c.b || 0) * scale)))];
  },
  applyPreview() {
    if (!this.built || !this.scene) return;
    const e = this.env || {};
    const fogCfg = e.fog || {};
    const fogRgb = this.cssColor(fogCfg.fogColor);
    const fogCol = new THREE.Color(fogRgb[0] / 255, fogRgb[1] / 255, fogRgb[2] / 255);
    // 天空色：sky 配置里顶部/侧面有颜色则混合，否则跟雾色一致
    const sky = e.sky || {};
    const skyTop = this.cssColor(sky.skyTop);
    const skyFront = this.cssColor(sky.skyFront);
    let bgR = fogRgb[0], bgG = fogRgb[1], bgB = fogRgb[2];
    if (skyTop[0] + skyTop[1] + skyTop[2] > 0 || skyFront[0] + skyFront[1] + skyFront[2] > 0) {
      bgR = Math.round((skyTop[0] * 0.6 + skyFront[0] * 0.4));
      bgG = Math.round((skyTop[1] * 0.6 + skyFront[1] * 0.4));
      bgB = Math.round((skyTop[2] * 0.6 + skyFront[2] * 0.4));
    }
    const bg = new THREE.Color(bgR / 255, bgG / 255, bgB / 255);
    this.scene.background = bg;
    const density = Number(fogCfg.fogDensity ?? 0);
    if (density > 0) {
      const near = Math.max(0, Number(fogCfg.fogStartDistance ?? 0)) * 0.22;
      const far = near + 160 / Math.max(0.0005, density * 18);
      this.scene.fog = new THREE.Fog(fogCol, near, Math.min(far, 460));
    } else this.scene.fog = null;

    const light = Number(sky.globalLight ?? 0.6);
    this.hemi.intensity = 0.6 + light * 1.4;
    this.sun.intensity = 0.5 + light * 1.8;
    this.sun.color.setRGB(1, 0.96, 0.9);

    const rain = e.rain || {};
    this.rainPts.visible = Number(rain.density ?? 0) > 0;
    const rc = this.cssColor(rain.color);
    this.rainPts.material.color.setRGB(rc[0] / 255, rc[1] / 255, rc[2] / 255);
    this.rainPts.material.size = Math.max(0.12, Number(rain.size?.w ?? 0.5) * 0.45);
    this.snowPts.visible = Number(e.snow?.density ?? 0) > 0 && ((Number(e.snow?.size?.w ?? 0) > 0) || Number(e.snow?.spinSpeed ?? 0) > 0);
    const sc = this.cssColor(e.snow?.color);
    this.snowPts.material.color.setRGB(sc[0] / 255, sc[1] / 255, sc[2] / 255);
    this.snowPts.material.size = Math.max(0.15, Number(e.snow?.size?.w ?? 0.3) * 0.5);
  },
  loop() {
    if (!this.running) return;
    this.raf = requestAnimationFrame(() => this.loop());
    if (!this.built || !this.renderer) return;
    const now = performance.now();
    const dt = Math.min(0.05, (now - (this._lastT || now)) / 1000);
    this._lastT = now;
    const e = this.env || {};
    const rain = e.rain || {}, snow = e.snow || {};
    if (this.rainPts.visible) {
      const pos = this.rainPts.geometry.attributes.position;
      const sp = (Number(rain.speed ?? 1) || 1) * 22;
      const dy = (Number(rain.direction?.y ?? 1) || 1);
      for (let i = 0; i < pos.count; i++) {
        let y = pos.getY(i) - sp * dy * dt;
        if (y < 0) { y += 32; pos.setX(i, (Math.random() - 0.5) * 56); pos.setZ(i, (Math.random() - 0.5) * 56); }
        pos.setY(i, y);
      }
      pos.needsUpdate = true;
    }
    if (this.snowPts.visible) {
      const pos = this.snowPts.geometry.attributes.position;
      const sp = (Number(snow.fallSpeed ?? 1) || 1) * 4.2;
      for (let i = 0; i < pos.count; i++) {
        let y = pos.getY(i) - sp * dt;
        if (y < 0) { y += 32; pos.setX(i, (Math.random() - 0.5) * 56); pos.setZ(i, (Math.random() - 0.5) * 56); }
        pos.setY(i, y);
      }
      pos.needsUpdate = true;
    }
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  },
};

/* ================================ 模型 ================================ */

export const mapModelsView = {
  el: null, pid: null, assets: null, models: [], query: '', selected: null, filter: 'all',
  renderer: null, scene: null, camera: null, controls: null, current: null, raf: 0, running: false,
  loader: null, token: 0,

  async mount(projectData) {
    this.pid = projectData.project.id;
    this.el = document.getElementById('view-mapmodels');
    this.assets = await api(`/api/projects/${this.pid}/map/assets`).catch(() => null);
    this.models = this.assets?.models || [];
    this.query = ''; this.filter = 'all';
    this.selected = this.models.length ? this.models[0].name : null;
    this.render();
    if (this.selected) this.select(this.selected);
  },
  show() { if (this.running) { this.resize(); return; } this.running = true; this.resize(); this.loop(); },
  hide() { this.running = false; cancelAnimationFrame(this.raf); this.raf = 0; },

  render() {
    this.running = false; cancelAnimationFrame(this.raf); this.raf = 0;
    clear(this.el);
    const root = h('div', { class: 'mp-body mp-models' });
    const listEl = h('div', { class: 'mp-tracks' });
    const total = this.models.length;
    const gltfCount = this.models.filter((m) => m.gltf).length;
    const left = h('div', { class: 'mp-panel mp-left' },
      panelTitle('模型', `${gltfCount} 个可预览 / 共 ${total}`),
      h('input', {
        class: 'input search-input', placeholder: '搜索模型名称', autocomplete: 'off',
        oninput: (e) => { this.query = e.target.value.trim().toLowerCase(); this.renderList(listEl); },
      }),
      h('div', { class: 'mp-filter-row' },
        ...[['all', '全部'], ['gltf', 'GLTF'], ['vox', '体素 .bin']].map(([k, label]) => h('button', {
          class: 'chip' + (this.filter === k ? ' active' : ''),
          onclick: (e) => { this.filter = k; e.target.closest('.mp-filter-row').querySelectorAll('.chip').forEach((c, i) => c.classList.toggle('active', ['all', 'gltf', 'vox'][i] === k)); this.renderList(listEl); },
        }, label)),
      ),
      listEl,
    );
    const stage = h('div', { class: 'mp-stage mm-stage' },
      h('div', { class: 'mm-canvas-wrap', id: 'mm-canvas-wrap' }),
      h('div', { class: 'mm-placeholder hidden', id: 'mm-placeholder' }),
      h('div', { class: 'mm-info', id: 'mm-info' }, '选择左侧模型'),
    );
    root.append(left, stage);
    this.el.append(root);
    this.listEl = listEl;
    this.renderList(listEl);
    this.initThree();
    this.resize();
    if (!this.el.classList.contains('hidden')) { this.running = true; this.loop(); }
  },

  renderList(listEl) {
    clear(listEl);
    const q = this.query;
    const list = this.models.filter((m) => {
      if (this.filter === 'gltf' && !m.gltf) return false;
      if (this.filter === 'vox' && m.gltf) return false;
      if (q && !m.name.toLowerCase().includes(q)) return false;
      return true;
    });
    if (!list.length) { listEl.append(h('div', { class: 'mp-empty' }, '没有匹配的模型')); return; }
    for (const m of list) {
      listEl.append(h('button', {
        class: 'mp-track' + (m.name === this.selected ? ' active' : ''),
        title: m.name,
        onclick: () => this.select(m.name),
      },
        h('span', { class: 'mp-ico' }, icon(m.gltf ? 'cube' : 'boxes', 11)),
        h('span', { class: 'mp-track-text' }, h('b', null, m.name), h('small', null, `${m.gltf ? 'GLTF' : '体素'} · ${fmtSize(m.size)}`)),
      ));
    }
  },

  initThree() {
    const wrap = document.getElementById('mm-canvas-wrap');
    if (!wrap) return;
    clear(wrap);
    const canvas = document.createElement('canvas');
    canvas.style.width = '100%'; canvas.style.height = '100%'; canvas.style.display = 'block';
    wrap.append(canvas);
    if (this.renderer) { this.renderer.dispose(); this.renderer = null; }
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x070707);
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.05, 2000);
    this.camera.position.set(5.5, 4, 6.5);
    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.09;
    this.controls.target.set(0, 0.8, 0);
    this.scene.add(new THREE.HemisphereLight(0xf2f4ff, 0x3a3d4a, 1.5));
    const sun = new THREE.DirectionalLight(0xffffff, 1.8);
    sun.position.set(6, 10, 5);
    this.scene.add(sun);
    const fill = new THREE.DirectionalLight(0xbcd4ff, 0.5);
    fill.position.set(-5, 4, -6);
    this.scene.add(fill);
    const grid = new THREE.GridHelper(20, 20, 0x2c2c2c, 0x161616);
    grid.position.y = -0.001;
    this.scene.add(grid);
    this.loader = this.loader || new GLTFLoader();
    new ResizeObserver(() => this.resize()).observe(wrap);
    if (this.raf) cancelAnimationFrame(this.raf); this.raf = 0; this.running = false;
    if (this.current) { this.scene.remove(this.current); this.current = null; }
    this.token++;
  },

  select(name) {
    this.selected = name;
    const m = this.models.find((x) => x.name === name);
    if (this.listEl) this.renderList(this.listEl);
    const ph = document.getElementById('mm-placeholder');
    const info = document.getElementById('mm-info');
    const showPlaceholder = (html) => {
      if (!ph) return;
      clear(ph);
      if (html) { ph.append(html); ph.classList.remove('hidden'); } else ph.classList.add('hidden');
    };
    if (info) {
      clear(info);
      info.append(
        h('span', { class: 'mm-name' }, m?.name || ''),
        h('span', { class: 'mm-meta' }, m ? `${m.gltf ? 'GLTF 模型' : '体素模型 (.bin)'} · ${fmtSize(m.size)}${m.bounds ? ` · ${m.bounds.join(' × ')}` : ''}${m.version != null ? ` · v${m.version}` : ''}` : ''),
      );
    }
    const token = ++this.token;
    if (!m) return;
    if (!m.gltf) {
      showPlaceholder(h('div', { class: 'mm-ph-inner' },
        h('div', { class: 'mm-ph-ico' }, icon('boxes', 26)),
        h('b', null, m.name),
        h('span', null, m.box3 ? '这是 Box3 / Voxa 模型（数据在 config/boxplay-voxa.json），暂不支持在此处 3D 预览；可在运行预览中查看实际摆放效果。' : '这个模型在导出包里只有体素数据（.bin + .json），没有 GLTF 网格，暂不支持 3D 预览。'),
        m.bounds ? h('small', null, `体素包围盒 ${m.bounds.join(' × ')} · 版本 ${m.version ?? '—'}`) : null,
      ));
      return;
    }
    showPlaceholder(h('div', { class: 'mm-ph-inner' }, h('div', { class: 'spin' }), h('span', null, '正在加载 ' + m.name + ' …')));
    const url = assetUrl(this.pid, `public/models/${m.name}/${m.gltf}`);
    this.loader.load(url, (gltf) => {
      if (token !== this.token) return;
      if (this.current) { this.scene.remove(this.current); this.current = null; }
      const obj = gltf.scene || gltf.scenes?.[0];
      if (!obj) { showPlaceholder(h('div', { class: 'mm-ph-inner' }, h('span', null, '模型为空'))); return; }
      // 居中并缩放到约 3 个单位
      const box = new THREE.Box3().setFromObject(obj);
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      const maxDim = Math.max(size.x, size.y, size.z, 0.001);
      const s = 3 / maxDim;
      const holder = new THREE.Group();
      obj.position.sub(center);
      holder.add(obj);
      holder.scale.setScalar(s);
      holder.position.y = 1.6;
      this.scene.add(holder);
      this.current = holder;
      this.controls.target.set(0, 1.6, 0);
      this.camera.position.set(3.1, 2.8, 3.9);
      this.controls.update();
      showPlaceholder(null);
      if (info) {
        let tris = 0;
        obj.traverse((o) => { if (o.isMesh && o.geometry) { const g = o.geometry; tris += g.index ? g.index.count / 3 : (g.attributes.position?.count || 0) / 3; } });
        info.append(h('span', { class: 'mm-meta' }, `· ${Math.round(tris).toLocaleString()} 三角面`));
      }
    }, undefined, (err) => {
      if (token !== this.token) return;
      showPlaceholder(h('div', { class: 'mm-ph-inner' }, h('div', { class: 'mm-ph-ico' }, icon('alert', 24)), h('b', null, 'GLTF 加载失败'), h('span', null, String(err?.message || err).slice(0, 200))));
    });
  },

  resize() {
    if (!this.renderer) return;
    const wrap = document.getElementById('mm-canvas-wrap');
    if (!wrap) return;
    const w = Math.max(1, wrap.clientWidth), hh = Math.max(1, wrap.clientHeight);
    this.renderer.setSize(w, hh, false);
    this.camera.aspect = w / hh;
    this.camera.updateProjectionMatrix();
  },
  loop() {
    if (!this.running) return;
    this.raf = requestAnimationFrame(() => this.loop());
    if (!this.renderer) return;
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  },
};