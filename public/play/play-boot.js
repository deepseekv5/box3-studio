// play-boot.js — Box3 Studio 内核运行页：
// 用老攸编辑器（github.com/deepseekv5/dao3）的运行时内核（GameRuntime / VoxelRenderer / VoxelWorld）
// 把一张神岛地图真正跑起来：主控玩家进入地图游玩、脚本全量执行、实体 / UI / 天气 / 背景音乐全部按原逻辑生效。
// 本文件只做「外壳装配」：拉内核世界数据 → 装图集 → 建体素场景 → 摆场景模型 → 启动 GameRuntime。
import * as THREE from 'three';
import { BlockAtlas } from '/kernel/js/atlas.js';
import { VoxelWorld } from '/kernel/js/world.js';
import { VoxelRenderer } from '/kernel/js/renderer.js';
import { sunDirFromPhase } from '/kernel/js/sun.js';
import { GameRuntime, logGameError } from '/kernel/js/game.js';
import { normalizeModelPivot, sanitizeModelGeometry, applyDefaultPlayerSounds } from '/kernel/js/gapi.js';
import { buildBoxModel } from '/kernel/js/box-model.js';
import { GLTFLoader } from '/kernel/vendor/three/GLTFLoader.js';

const $ = (id) => document.getElementById(id);
const pid = new URLSearchParams(location.search).get('pid') || '';

/* ------------------------------- 加载动画控制 ------------------------------- */
const STEP_DEFS = [
  ['world', '地图存档'],
  ['atlas', '方块图集'],
  ['chunks', '体素区块'],
  ['models', '场景模型'],
  ['scripts', '脚本运行时'],
];
const stepEls = new Map();
let bootPct = 0;
function initBootSteps() {
  const host = $('pbSteps');
  if (!host) return;
  for (const [key, label] of STEP_DEFS) {
    const el = document.createElement('span');
    el.className = 'pb-step';
    el.innerHTML = '<i></i>' + label;
    host.appendChild(el);
    stepEls.set(key, el);
  }
}
function setStep(key, stateName) {
  const el = stepEls.get(key);
  if (!el) return;
  el.classList.toggle('on', stateName === 'on');
  el.classList.toggle('done', stateName === 'done');
}
function stage(pct, text, stepKey) {
  bootPct = Math.max(bootPct, Math.min(99, pct));
  const bar = $('pbBar'), num = $('pbPct'), st = $('pbStage');
  if (bar) bar.style.width = bootPct + '%';
  if (num) num.textContent = Math.round(bootPct) + '%';
  if (st && text) st.textContent = text;
  if (stepKey) {
    for (const [k] of STEP_DEFS) {
      if (k === stepKey) setStep(k, 'on');
      else if (bootPct >= 0 && stepEls.get(k)?.classList.contains('on')) setStep(k, 'done');
    }
  }
}
function bootFail(err) {
  const st = $('pbStage');
  const box = document.createElement('div');
  box.className = 'pb-err';
  box.textContent = '进入地图失败：' + String((err && (err.stack || err.message)) || err);
  st.innerHTML = '';
  st.appendChild(box);
  const act = document.createElement('div');
  act.className = 'pb-actions';
  const retry = document.createElement('button'); retry.textContent = '重新载入'; retry.onclick = () => location.reload();
  const back = document.createElement('button'); back.textContent = '返回编辑器'; back.onclick = () => exitPlay();
  const copy = document.createElement('button'); copy.textContent = '复制错误信息';
  copy.onclick = () => {
    const txt = (Array.isArray(window.__errLog) && window.__errLog.length ? window.__errLog.join('\n') : box.textContent) + '\n---\n' + box.textContent;
    const done = () => { copy.textContent = '已复制'; setTimeout(() => { copy.textContent = '复制错误信息'; }, 1600); };
    try { navigator.clipboard.writeText(txt).then(done).catch(() => {}); } catch { /* ignore */ }
  };
  act.append(retry, back, copy);
  st.appendChild(act);
  const bar = $('pbBar'); if (bar) bar.style.width = '100%';
  const num = $('pbPct'); if (num) num.textContent = '!';
  console.error('[play-boot]', err);
}
function bootDone() {
  bootPct = 100;
  const bar = $('pbBar'); if (bar) bar.style.width = '100%';
  const num = $('pbPct'); if (num) num.textContent = '100%';
  for (const [k] of STEP_DEFS) setStep(k, 'done');
  const boot = $('playBoot');
  if (boot) {
    setTimeout(() => boot.classList.add('gone'), 260);
    setTimeout(() => { boot.style.display = 'none'; }, 900);
  }
  try { window.parent && window.parent !== window && window.parent.postMessage({ source: 'box3-play', type: 'ready' }, '*'); } catch { /* ignore */ }
}

/* ------------------------------- 退出回编辑器 ------------------------------- */
let exited = false;
function exitPlay() {
  if (exited) return;
  exited = true;
  try { window.parent && window.parent !== window && window.parent.postMessage({ source: 'box3-play', type: 'exit' }, '*'); } catch { /* ignore */ }
}

/* --------------------------- 玩家 meta（老攸编辑器口径） --------------------------- */
function migratePlayerMeta(raw) {
  const p = Object.assign({}, raw || {});
  try { applyDefaultPlayerSounds(p); } catch { /* 没有该槽就跳过 */ }
  const validCam = ['follow', 'fps', 'fixed', 'relative'].includes(p.cameraMode);
  if (p._units === 'tick') {
    if (!(p._camSet && validCam)) p.cameraMode = 'follow';
    return p;
  }
  const out = Object.assign({ _units: 'tick', name: '玩家', cameraMode: 'follow' }, p);
  if (!validCam) out.cameraMode = 'follow';
  return out;
}

/* --------------------------- 场景模型：按实体树真实摆放 --------------------------- */
function makeMeshLoader(pid, atlas) {
  const cache = new Map();
  const enc = encodeURIComponent;
  const base = (mesh) => `/api/projects/${pid}/asset/public/models/${enc(mesh)}/${enc(mesh)}`;
  async function load(mesh) {
    if (cache.has(mesh)) return cache.get(mesh);
    const job = (async () => {
      let info = null;
      try {
        const r = await fetch(base(mesh) + '.json');
        if (r.ok) info = await r.json();
      } catch { /* 没有 json 也能靠 .gltf */ }
      // 1) .gltf / .glb
      for (const ext of ['.gltf', '.glb']) {
        try {
          const r = await fetch(base(mesh) + ext);
          if (!r.ok) continue;
          const buf = await r.arrayBuffer();
          const gltf = await new Promise((res, rej) => new GLTFLoader().parse(buf, '', res, rej));
          const scene = gltf.scene || gltf.scenes?.[0];
          if (!scene) continue;
          sanitizeModelGeometry(scene);
          return normalizeModelPivot(scene);
        } catch { /* 试下一个来源 */ }
      }
      // 2) 官方 .bin（box-model 解码，bounds + renderBoxOffset 归一枢轴）
      try {
        const r = await fetch(base(mesh) + '.bin');
        if (r.ok) {
          const obj = buildBoxModel(new Uint8Array(await r.arrayBuffer()));
          sanitizeModelGeometry(obj);
          return normalizeModelPivot(obj, { bounds: info && info.bounds, renderBoxOffset: info && info.renderBoxOffset });
        }
      } catch { /* 解不出来就跳过 */ }
      return null;
    })();
    cache.set(mesh, job);
    return job;
  }
  return { load, cache };
}

// 老攸编辑器里「藏在世界外的陈设」（y=-114514 等）不进运行场景
function isOutsideWorld(e) {
  const [x, y, z] = e.position || [];
  if (![x, y, z].every(Number.isFinite)) return true;
  return y < -32 || x < -24 || z < -24 || x > 300 || z > 300;
}

async function loadSceneModels(state, renderer, atlas, pid, onProgress) {
  const ents = (state.meta.entities || []).filter((e) => e && e.mesh && Array.isArray(e.position) && !isOutsideWorld(e));
  const byMesh = new Map();
  for (const e of ents) {
    if (!byMesh.has(e.mesh)) byMesh.set(e.mesh, []);
    byMesh.get(e.mesh).push(e);
  }
  const loader = makeMeshLoader(pid, atlas);
  const meshes = [...byMesh.keys()];
  let doneMesh = 0, doneEnt = 0;
  const totalEnt = ents.length;
  const models = [];
  let cursor = 0;
  const worker = async () => {
    while (cursor < meshes.length) {
      const mesh = meshes[cursor++];
      let src = null;
      try { src = await loader.load(mesh); } catch { src = null; }
      if (src) {
        for (const e of byMesh.get(mesh)) {
          const obj = src.clone(true);
          const p = e.position || [0, 0, 0];
          const q = Array.isArray(e.orientation) && e.orientation.length === 4 ? e.orientation : [0, 0, 0, 1];
          const s = Array.isArray(e.scale) ? e.scale : [e.scale ?? 1, e.scale ?? 1, e.scale ?? 1];
          obj.position.set(p[0], p[1], p[2]);
          obj.quaternion.set(q[0], q[1], q[2], q[3]);
          obj.scale.set(Number(s[0]) || 1, Number(s[1]) || 1, Number(s[2]) || 1);
          obj.visible = e.meshInvisible !== true;
          obj.userData.modelName = mesh;
          obj.userData.entityId = e.id;
          renderer.models.add(obj);
          models.push(Object.assign({}, e, {
            name: e.name || e.id,
            meshName: e.mesh,
            object: obj,
            hidden: !!e.meshInvisible,
            pos: p,
          }));
          doneEnt++;
        }
      } else {
        doneEnt += byMesh.get(mesh).length;
      }
      doneMesh++;
      onProgress(doneEnt, totalEnt, mesh);
      await new Promise((r) => setTimeout(r, 0));
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, Math.max(1, meshes.length)) }, worker));
  state.models = models;
  // 大量重复模型合批成 InstancedMesh（编辑器同一套：静批 + 每帧矩阵同步）
  try { renderer.buildModelBatches(state.models); } catch { /* 不合批也能跑 */ }
  return { total: totalEnt, meshes: meshes.length };
}

/* ---------------------------------- 启动 ---------------------------------- */
const KERNEL_TERRAIN_DEFAULTS = {
  skyTop: 0x43688f, skyBottom: 0xe4ddd0, fogDensity: 0.006, sunIntensity: 2.4, ambient: 0.22, hemi: 0.65,
  shadows: true, grid: true, glow: 0.9, dayNight: 0.35, exposure: 1.12, weather: 'clear',
  weatherLevels: { rain: 0, snow: 0, thunder: 0, cloud: 0, wind: 0 }, weatherCycleSeconds: 60,
};

let game = null;

async function boot() {
  initBootSteps();
  if (!pid) throw new Error('缺少项目 id（?pid=）');
  const titleEl = $('pbTitle');

  /* 1. 读取内核世界（体素 + 完整 meta：脚本 / 实体 / 玩家 / 天气 / UI / 声音） */
  stage(6, '正在读取地图存档…', 'world');
  const resp = await fetch(`/api/projects/${pid}/kernel-world`);
  if (!resp.ok) throw new Error('读取地图数据失败 HTTP ' + resp.status);
  const wd = await resp.json();
  if (!wd || !wd.meta) throw new Error('地图数据为空');
  const meta = wd.meta;
  if (titleEl) titleEl.textContent = meta.name || '未命名地图';
  document.title = (meta.name || '地图') + ' · Box3 Studio 运行';
  window.__playMeta = { title: meta.name || '', author: '', back: '' };

  /* 2. 图集 */
  stage(14, '正在装载方块图集…', 'atlas');
  const atlas = new BlockAtlas();
  await atlas.load('/kernel/data');

  /* 3. 渲染器 + 体素世界 */
  const canvas = $('viewport');
  const renderer = new VoxelRenderer(canvas, atlas);
  for (const m of [renderer.opaqueMat, renderer.transparentMat, renderer.waterMat, renderer.glowMat, renderer.barrierMat]) {
    m.map = atlas.texture; m.needsUpdate = true;
  }
  renderer.setAtlasParams(atlas);

  stage(24, '正在解码体素…', 'chunks');
  const world = VoxelWorld.fromPayload(wd);
  world.meta = meta;

  const state = {
    tool: 'build', currentBlock: 127,
    terrain: Object.assign({}, KERNEL_TERRAIN_DEFAULTS, meta.terrain || {}),
    meta,
    scripts: meta.scripts || [],
    entities: [],
    models: [],
    assets: { audio: {}, meshes: {}, meshNames: meta.meshNames || [] },
  };
  const playerInit = meta.player && meta.player.initialPosition;
  renderer.setWorld(world, playerInit);
  renderer.fpControls.setWorld(world);
  const applyTerrain = () => {
    const t = state.terrain || {};
    renderer.setTerrain({
      skyTop: t.skyTop, skyBottom: t.skyBottom, fogDensity: t.fogDensity, sunIntensity: t.sunIntensity,
      ambient: t.ambient, hemi: t.hemi, shadows: t.shadows, grid: t.grid, glow: t.glow, exposure: t.exposure,
      sunDir: sunDirFromPhase(0.25),
    });
    renderer.setClearEditor();
  };
  applyTerrain();
  renderer.start();

  stage(34, '正在生成可见区块…', 'chunks');
  await renderer.waitForVisibleChunks((p) => stage(34 + p * 24, `正在生成可见区块 ${Math.round(p * 100)}%`, 'chunks'));

  /* 4. 场景模型（按实体树真实位置摆放） */
  stage(60, '正在载入场景模型…', 'models');
  const modelStat = await loadSceneModels(state, renderer, atlas, pid, (done, total, mesh) => {
    stage(60 + (total ? (done / total) * 30 : 30), `正在载入场景模型 ${done} / ${total}${mesh ? ' · ' + mesh : ''}`, 'models');
  });

  /* 5. 启动 GameRuntime：主控玩家进入地图、脚本全量执行、UI / 天气 / 背景音乐全生效 */
  stage(93, '正在启动脚本运行时…', 'scripts');
  const audioBase = meta.audioRoot || `/api/projects/${pid}/asset/public/audios/`;
  const playAssets = {
    audio: {}, audioBase,
    audioNames: meta.audioNames || [],
    meshes: {},
    ensureMesh: async (base) => {
      const loader = makeMeshLoader(pid, atlas);
      const object = await loader.load(String(base || '').replace(/.*[\\/]/, ''));
      return object ? { object, scale: 1 } : null;
    },
    pictureNames: meta.pictureNames || [],
    lutNames: meta.lutNames || [],
    partNames: meta.partNames || [],
  };
  const player = migratePlayerMeta(meta.player);
  if (player && player.initialPosition && Array.isArray(meta.entities)) {
    // 玩家出生点在世界外时（官方导出常见）退回地图中心，由 GameRuntime 自己再落一次
    const ip = player.initialPosition;
    const [sx, sy, sz] = world.shape;
    if (!(Number.isFinite(+ip.x) && +ip.x >= 0 && +ip.x < sx && +ip.z >= 0 && +ip.z < sz)) {
      player.initialPosition = { x: sx / 2, y: Math.min(40, sy - 4), z: sz / 2 };
    }
  }

  let stopping = false;
  const ctx = {
    world, renderer, atlas, state,
    worldId: pid,
    toast: (msg) => { const t = $('gameHint'); if (t) { t.textContent = String(msg || ''); t.classList.add('show'); clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('show'), 2600); } },
    save: () => {},
    stopPlay: () => {
      if (stopping) return;
      stopping = true;
      try { if (game) game.stop(); } catch (e) { console.warn('[play] stop', e); }
      exitPlay();
    },
  };
  window.__editor = ctx;
  window.__stopPlay = ctx.stopPlay;

  game = new GameRuntime(ctx);
  window.__game = game;
  game.spawnPoint = meta.spawnPoint || game.spawnPoint;
  if (state.terrain.weatherLevels) {
    meta.worldSettings = Object.assign({}, meta.worldSettings, {
      rainDensity: state.terrain.weatherLevels.rain || 0,
      snowDensity: state.terrain.weatherLevels.snow || 0,
      initialWeather: state.terrain.weather || 'clear',
    });
    game.thunderDensity = state.terrain.weatherLevels.thunder || 0;
    game.weatherCycleTicks = (state.terrain.weatherCycleSeconds || 60) * 60;
  }
  game.gameRules = Object.assign({}, game.gameRules, meta.gameRules || {});

  await game.start({ scripts: state.scripts, assets: playAssets, player });

  // 异步错误 → 游戏控制台
  setInterval(() => {
    try { while (game && game.running && window.__errs && window.__errs.length) logGameError(window.__errs.shift()); } catch { /* ignore */ }
  }, 400);
  // 脚本里如果改了原始 player meta（极少见）不影响退出：运行期改动不落盘
  window.__playStat = { models: modelStat.total, meshes: modelStat.meshes, scripts: state.scripts.length, kernelSource: wd.kernelSource || '' };
  console.info('[play] 地图已启动', window.__playStat);
  bootDone();
}

window.addEventListener('keydown', (e) => {
  // Ctrl/⌘+W 之外的浏览器关闭不管；F5 刷新由浏览器处理
  if (e.key === 'F11') return;
});

boot().catch((err) => { bootFail(err); });

/* ================= 1.7.0 · 运行页工具：F3 性能面板 / F2 沉浸模式 / 加载统计 ================= */
(function playTools() {
  const $id = (id) => document.getElementById(id);
  const t0 = performance.now();
  window.__bootMs = 0;

  // 加载耗时统计：等加载层隐藏后写到脚注
  const bootWatch = setInterval(() => {
    const b = $id('playBoot');
    if (b && (b.classList.contains('gone') || b.style.display === 'none')) {
      window.__bootMs = Math.round(performance.now() - t0);
      const foot = $id('pbFoot');
      if (foot && !/加载用时/.test(foot.textContent)) foot.textContent += ` · 加载用时 ${(window.__bootMs / 1000).toFixed(1)}s`;
      clearInterval(bootWatch);
    }
  }, 250);
  setTimeout(() => clearInterval(bootWatch), 90000);

  /* ---------- F3 性能面板 ---------- */
  let perfOn = false, perfEl = null, perfTimer = null;
  let frames = 0, winStart = performance.now(), fps = 0, frameMs = 16.7;
  function loop(now) {
    const dt = now - (loop._last || now);
    loop._last = now;
    if (dt > 0 && dt < 1000) frameMs = frameMs * 0.9 + dt * 0.1;
    frames++;
    if (now - winStart >= 500) { fps = Math.round((frames * 1000) / (now - winStart)); frames = 0; winStart = now; }
    if (perfOn) paintPerf();
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  function memText() {
    const m = performance.memory;
    if (!m) return '—';
    return `${Math.round(m.usedJSHeapSize / 1048576)} / ${Math.round(m.jsHeapSizeLimit / 1048576)} MB`;
  }
  function paintPerf() {
    if (!perfEl) return;
    const g = window.__game || {};
    const st = window.__playStat || {};
    const tickVal = g.tick ?? g.ticks ?? g.serverTick ?? g.worldTick ?? null;
    const coords = ($id('gameCoords')?.textContent || '').trim() || '—';
    const gstate = ($id('gameState')?.textContent || '').trim();
    const q = ($id('qualityLabel')?.textContent || '').trim();
    const rows = [
      ['FPS', String(fps), fps >= 50 ? 'good' : fps >= 30 ? 'mid' : 'bad'],
      ['帧耗时', frameMs.toFixed(1) + ' ms', frameMs <= 20 ? 'good' : frameMs <= 33 ? 'mid' : 'bad'],
      ['JS 堆内存', memText(), ''],
      ['Game tick', tickVal == null ? '—' : String(tickVal), ''],
      ['玩家坐标', coords, ''],
      ['状态', gstate || '—', ''],
      ['模型 / 网格', `${st.models ?? '—'} / ${st.meshes ?? '—'}`, ''],
      ['脚本数', String(st.scripts ?? '—'), ''],
      ['内核来源', st.kernelSource || '—', ''],
      ['画质', q || '—', ''],
      ['画布', `${window.innerWidth}×${window.innerHeight} @${window.devicePixelRatio || 1}x`, ''],
      ['加载用时', window.__bootMs ? (window.__bootMs / 1000).toFixed(1) + ' s' : '—', ''],
    ];
    perfEl.innerHTML = '<header><b>性能监视</b><span>F3 关闭</span></header>' + rows.map(([k, v, cls]) =>
      `<div class="pp-row"><i>${k}</i><b class="${cls || ''}">${String(v).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]))}</b></div>`).join('');
  }
  function togglePerf(force) {
    perfOn = force === undefined ? !perfOn : !!force;
    if (perfOn) {
      if (!perfEl) {
        perfEl = document.createElement('div');
        perfEl.id = 'pePerf';
        perfEl.className = 'pe-perf';
        document.body.appendChild(perfEl);
      }
      perfEl.style.display = 'block';
      paintPerf();
    } else if (perfEl) perfEl.style.display = 'none';
  }

  /* ---------- F2 沉浸模式（隐藏 HUD） ---------- */
  let cinemaOn = false, tipEl = null, tipTimer = null;
  function flashTip(text) {
    if (!tipEl) {
      tipEl = document.createElement('div');
      tipEl.id = 'peTip';
      tipEl.className = 'pe-tip';
      document.body.appendChild(tipEl);
    }
    tipEl.textContent = text;
    tipEl.classList.add('show');
    clearTimeout(tipTimer);
    tipTimer = setTimeout(() => tipEl.classList.remove('show'), 1800);
  }
  function toggleCinema(force) {
    cinemaOn = force === undefined ? !cinemaOn : !!force;
    document.body.classList.toggle('hud-cinema', cinemaOn);
    flashTip(cinemaOn ? '沉浸模式：已隐藏 HUD（按 F2 恢复）' : '已恢复 HUD');
  }

  /* ---------- 快捷键 ---------- */
  window.addEventListener('keydown', (e) => {
    if (e.key === 'F3') { e.preventDefault(); e.stopPropagation(); togglePerf(); }
    else if (e.key === 'F2') { e.preventDefault(); e.stopPropagation(); toggleCinema(); }
  }, true);

  /* ---------- 页面隐藏时安全停掉运行（避免音频/定时器泄漏） ---------- */
  window.addEventListener('pagehide', () => {
    try { if (typeof window.__stopPlay === 'function') window.__stopPlay(); } catch { /* ignore */ }
  });

  window.__playTools = { togglePerf, toggleCinema, flashTip, get fps() { return fps; }, get cinema() { return cinemaOn; }, get perf() { return perfOn; } };
})();
