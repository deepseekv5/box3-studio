// 方块搭建：3D 体素编辑器 —— 分块合并网格 + 面剔除 + AO，支持 Box3 场景与神岛地图导出包（256×64×256 / 73 万体素）
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { loadBlocks, getBlockData, drawBlockThumb, blockCategories, CATEGORY_LABELS, blockZh } from './blocks.js';
import { api, h, clear, toast, promptModal, confirmModal, clockNow } from './api.js';
import { icon } from './icons.js';
import { runtimeView } from './runtime.js';

const K = (x, y, z) => x + ',' + y + ',' + z;
const parseK = (k) => k.split(',').map(Number);
const nextFrame = () => new Promise((r) => setTimeout(r, 24));
const TOOL_INFO = {
  place: { label: '放置', key: '1', icon: 'cursor', help: '左键点击方块表面 / 地面 → 放置当前方块；右键点击 → 删除' },
  erase: { label: '擦除', key: '2', icon: 'eraser', help: '左键点击方块 → 删除；右键同样可删除' },
  paint: { label: '涂色', key: '3', icon: 'brush', help: '左键点击方块 → 替换为当前方块（可配合 R 旋转）' },
  pick: { label: '吸取', key: '4', icon: 'pipette', help: '左键点击方块 → 把它设为当前方块' },
  box: { label: '框选', key: '5', icon: 'marquee', help: '左键点第一格、再点对角格 → 填满长方体区域（右键取消）' },
};

let app = null;
let project = null;
let scenes = [];
let currentFile = null;
let scene = null;
let cells = new Map();
let selectedBlock = 'grass';
let tool = 'place';
let rotation = 0;
let undoStack = [];      // 每条 = [{ k, old, neu }] 增量
let redoStack = [];
let editTx = null;       // 当前编辑事务：Map<key, 旧值|null>
let dirty = false;
let saveTimer = null;
let saving = false;
let boxStart = null;
let initialized = false;
let visible = false;
let paletteCat = 'all';
let paletteQuery = '';
let hoverState = null;

// 神岛地图模式
let mapMode = false;
let mapMeta = null;
let mapPayloadMeta = null;   // { shape, stride, origin, dir }
let mapDims = null;          // { sx, sy, sz }

// Three.js
let renderer, scene3d, camera, controls, raycaster, pointer;
let groundPlane, gridHelper, ghost, ghostEdges, hoverOutline, spawnMarker;
let chunkRoot = null;
let atlasTexture = null;
let opaqueMat = null, transparentMat = null;
let downInfo = null;

/* ----------------------------- 体素网格常量 ----------------------------- */

const CHUNK = 16;
const PAD = 2;
const CH_S = CHUNK + PAD * 2;
const CH_L = CH_S * CH_S * CH_S;

// 槽位沿用官方 faceOrder：0左 1右 2底 3顶 4前(-Z) 5后(+Z)；绕序从外侧看逆时针
const FACES = [
  { dir: [1, 0, 0], slot: 1, corners: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]], uv: [[0, 0], [1, 0], [1, 1], [0, 1]] },
  { dir: [-1, 0, 0], slot: 0, corners: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]], uv: [[0, 0], [1, 0], [1, 1], [0, 1]] },
  { dir: [0, 1, 0], slot: 3, corners: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]], uv: [[0, 1], [1, 1], [1, 0], [0, 0]] },
  { dir: [0, -1, 0], slot: 2, corners: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], uv: [[0, 0], [1, 0], [1, 1], [0, 1]] },
  { dir: [0, 0, 1], slot: 5, corners: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], uv: [[0, 0], [1, 0], [1, 1], [0, 1]] },
  { dir: [0, 0, -1], slot: 4, corners: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]], uv: [[0, 0], [1, 0], [1, 1], [0, 1]] },
];
const FACE_TINT = [0.9, 0.83, 1.0, 0.66, 0.95, 0.78];
const AO_LUM = [0.52, 0.7, 0.86, 1];
// 旋转码：0=正面朝北(-Z)，每顺时针 90° 记 1。某世界面看到的是旋转前哪个槽位的贴图
const SLOT_DIR = { 4: 0, 1: 1, 5: 2, 0: 3 };
const DIR_SLOT = [4, 1, 5, 0];
const ROT_FACE = [0, 1, 2, 3].map((t) => {
  const m = [0, 1, 2, 3, 4, 5];
  for (const s of [0, 1, 4, 5]) m[s] = DIR_SLOT[(SLOT_DIR[s] - t + 4) % 4];
  return m;
});
// 每个面 4 个顶点的 AO 邻接样本偏移（相对面外邻居格）
const AO_OFFS = FACES.map((F) => {
  const ax = F.dir[0] !== 0 ? 0 : (F.dir[1] !== 0 ? 1 : 2);
  const t1 = ax === 0 ? 1 : 0, t2 = ax === 2 ? 1 : 2;
  return F.corners.map((c) => {
    const s1 = c[t1] === 1 ? 1 : -1, s2 = c[t2] === 1 ? 1 : -1;
    const o1 = [0, 0, 0], o2 = [0, 0, 0], od = [0, 0, 0];
    o1[t1] = s1; o2[t2] = s2; od[t1] = s1; od[t2] = s2;
    return [o1, o2, od];
  });
});
const CHUNK_STRIDE = [1, CH_S, CH_S * CH_S];
const chunkMeshes = new Map();
const touchedKeys = new Set();
let _local = new Array(CH_L);
let tileRects = [];
let _solidCache = null;

// DOM refs
const $ = (id) => document.getElementById(id);
let canvasEl, wrapEl, statusPos, statusStat, statusRot, helpEl, sideEl, toolbarEl;

/* ------------------------------- 初始化入口 ------------------------------- */

export const builder = {
  async mount(projectData, callbacks) {
    app = callbacks;
    project = projectData.project;
    scenes = projectData.scenes || [];
    const blocksData = await loadBlocks();
    if (!initialized) { await initThree(blocksData); buildPalette(); bindStaticEvents(); initialized = true; }
    if (project && project.kind === 'map') {
      await loadMapProject();
    } else {
      mapMode = false; mapMeta = null; mapDims = null; mapPayloadMeta = null;
      applyWorldDefaults();
      renderToolbar();
      renderSceneOptions();
      if (scenes.length) {
        const file = (currentFile && scenes.find((s) => s.file === currentFile)?.file) || scenes[0].file;
        await loadScene(file);
      } else {
        currentFile = null; scene = null; cells = new Map(); rebuildMeshes(); renderSide(); showEmptyState(true);
      }
    }
  },
  show() { visible = true; if (initialized) { resize(); } },
  hide() { if (runtimeView.isRunning()) runtimeView.exit(true); visible = false; if (dirty) saveScene(false); },
  async refreshScenes(newScenes) { scenes = newScenes || scenes; renderSceneOptions(); },

  async reloadFromDisk() {
    if (mapMode) { if (!dirty) await loadMapProject(); return; }
    const sceneList = scenes.find((s) => s.file === currentFile);
    if (sceneList && !dirty) await loadScene(currentFile);
  },
  isVisible: () => visible,
  saveNow: () => saveScene(true),
  flush: () => { if (dirty) { if (mapMode) saveMap(false); else saveScene(false); } },
  runtime() {
    return {
      THREE, scene: scene3d, camera, controls, renderer, cells, parseK, mapDims, mapMeta, project, wrap: wrapEl,
      applyWorldDefaults,
      setRunMode(on) {
        const v = $('view-builder');
        if (v) v.classList.toggle('run-mode', !!on);
        requestAnimationFrame(() => { if (visible) resize(); });
      },
    };
  },
};

function showEmptyState(show) {
  let emptyEl = document.getElementById('builder-empty');
  if (!emptyEl) {
    emptyEl = h('div', { id: 'builder-empty', class: 'voxa-empty', style: { position: 'absolute', inset: '0', background: 'rgba(5,5,5,.92)' } });
    wrapEl.append(emptyEl);
  }
  if (!show) { emptyEl.classList.add('hidden'); return; }
  clear(emptyEl);
  emptyEl.append(
    h('h2', null, '还没有方块场景'),
    h('p', { style: { maxWidth: '420px', lineHeight: '1.7' } }, '点击下面的按钮新建一个场景。搭建结果会保存为 src/scenes/<id>.scene.json，游戏里的 <Box3Scene> 会直接加载它。'),
    h('button', { class: 'btn accent', onclick: () => createNewScene() }, icon('plus', 12), h('span', null, '新建场景')),
  );
  emptyEl.classList.remove('hidden');
}

function showLoading(text) {
  let el = document.getElementById('builder-loading');
  if (!el) {
    el = h('div', { id: 'builder-loading', class: 'voxa-empty', style: { position: 'absolute', inset: '0', background: 'rgba(5,5,5,.86)', zIndex: 9 } });
    wrapEl.append(el);
  }
  clear(el);
  el.append(h('div', { class: 'spin' }), h('p', { style: { marginTop: '14px' } }, text || '加载中…'));
  el.classList.remove('hidden');
}
function hideLoading() {
  const el = document.getElementById('builder-loading');
  if (el) el.classList.add('hidden');
}

/* -------------------------------- Three.js -------------------------------- */

async function initThree(blocksData) {
  canvasEl = $('builder-canvas');
  wrapEl = $('builder-canvas-wrap');
  statusPos = $('builder-pos');
  statusStat = $('builder-stat');
  statusRot = $('builder-rot');
  helpEl = $('builder-help');
  sideEl = $('builder-side');
  toolbarEl = $('builder-toolbar');

  renderer = new THREE.WebGLRenderer({ canvas: canvasEl, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

  scene3d = new THREE.Scene();
  scene3d.background = new THREE.Color(0x050505);
  scene3d.fog = new THREE.Fog(0x050505, 70, 190);

  camera = new THREE.PerspectiveCamera(50, 1, 0.1, 600);
  camera.position.set(14, 16, 20);

  controls = new OrbitControls(camera, canvasEl);
  controls.target.set(0, 1, 0);
  controls.enableDamping = true;
  controls.dampingFactor = 0.09;
  controls.maxPolarAngle = Math.PI * 0.495;
  controls.minDistance = 2;
  controls.maxDistance = 140;
  controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
  controls.update();

  scene3d.add(new THREE.HemisphereLight(0xf2f4ff, 0x4a4c5a, 1.35));
  const sun = new THREE.DirectionalLight(0xffffff, 1.75);
  sun.position.set(28, 46, 22);
  scene3d.add(sun);
  const fill = new THREE.DirectionalLight(0xbcd4ff, 0.45);
  fill.position.set(-24, 18, -20);
  scene3d.add(fill);

  gridHelper = new THREE.GridHelper(96, 96, 0x2f2f2f, 0x181818);
  gridHelper.material.transparent = true;
  gridHelper.material.opacity = 0.65;
  gridHelper.position.y = 0.003;
  scene3d.add(gridHelper);

  groundPlane = new THREE.Mesh(new THREE.PlaneGeometry(800, 800), new THREE.MeshBasicMaterial({ visible: false }));
  groundPlane.rotation.x = -Math.PI / 2;
  scene3d.add(groundPlane);

  // 选中方块线框
  hoverOutline = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(1.006, 1.006, 1.006)),
    new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 }),
  );
  hoverOutline.visible = false;
  scene3d.add(hoverOutline);

  // 放置预览幽灵方块
  ghost = new THREE.Mesh(
    new THREE.BoxGeometry(1.001, 1.001, 1.001),
    new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.22, depthWrite: false }),
  );
  ghost.visible = false;
  scene3d.add(ghost);

  ghostEdges = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(1.006, 1.006, 1.006)),
    new THREE.LineBasicMaterial({ color: 0xf2b23e }),
  );
  ghostEdges.visible = false;
  scene3d.add(ghostEdges);

  // 出生点标记
  spawnMarker = new THREE.Group();
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.22, 0.7, 4), new THREE.MeshBasicMaterial({ color: 0xf5a524 }));
  cone.rotation.x = Math.PI;
  cone.position.y = 0.85;
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.9, 4), new THREE.MeshBasicMaterial({ color: 0xf5a524 }));
  stem.position.y = 0.45;
  spawnMarker.add(cone, stem);
  spawnMarker.visible = false;
  scene3d.add(spawnMarker);

  const loader = new THREE.TextureLoader();
  atlasTexture = await loader.loadAsync('/data/block-atlas.png');
  atlasTexture.colorSpace = THREE.SRGBColorSpace;
  atlasTexture.magFilter = THREE.NearestFilter;
  atlasTexture.minFilter = THREE.NearestFilter;
  atlasTexture.generateMipmaps = false;

  opaqueMat = new THREE.MeshLambertMaterial({ map: atlasTexture, vertexColors: true });
  transparentMat = new THREE.MeshLambertMaterial({ map: atlasTexture, vertexColors: true, transparent: true, opacity: 0.72, depthWrite: false });

  chunkRoot = new THREE.Group();
  scene3d.add(chunkRoot);

  raycaster = new THREE.Raycaster();
  pointer = new THREE.Vector2();

  new ResizeObserver(() => { if (visible) resize(); }).observe(wrapEl);
  animate();
}

function applyWorldDefaults() {
  if (!scene3d) return;
  if (mapMode) {
    scene3d.fog = new THREE.Fog(0x050505, 420, 1500);
    camera.far = 4000; camera.updateProjectionMatrix();
    controls.maxDistance = 1400; controls.minDistance = 3;
    controls.maxPolarAngle = Math.PI * 0.495;
    gridHelper.visible = false;
    groundPlane.visible = false;
  } else {
    scene3d.fog = new THREE.Fog(0x050505, 70, 190);
    camera.far = 600; camera.updateProjectionMatrix();
    controls.maxDistance = 140; controls.minDistance = 2;
    controls.maxPolarAngle = Math.PI * 0.495;
    gridHelper.visible = true;
    groundPlane.visible = true;
  }
}

function resize() {
  if (!renderer || !wrapEl) return;
  const w = Math.max(1, wrapEl.clientWidth), hh = Math.max(1, wrapEl.clientHeight);
  renderer.setSize(w, hh, false);
  camera.aspect = w / hh;
  camera.updateProjectionMatrix();
}
function animate() {
  requestAnimationFrame(animate);
  if (!visible || !renderer) return;
  controls.update();
  renderer.render(scene3d, camera);
}

/* --------------------------- 分块体素网格（合并 + AO） --------------------------- */

function tileRect(t) {
  let r = tileRects[t];
  if (r) return r;
  const D = getBlockData();
  const col = t % D.columns, row = Math.floor(t / D.columns);
  const x0 = col * D.cellSize + D.pad, y0 = row * D.cellSize + D.pad;
  r = {
    u0: x0 / D.atlasW, u1: (x0 + D.tileSize) / D.atlasW,
    vTop: 1 - y0 / D.atlasH, vBot: 1 - (y0 + D.tileSize) / D.atlasH,
  };
  tileRects[t] = r;
  return r;
}

function disposeObj(mesh) {
  if (!mesh) return;
  chunkRoot.remove(mesh);
  if (mesh.geometry) mesh.geometry.dispose();
}
function clearChunks() {
  for (const [, entry] of chunkMeshes) { disposeObj(entry.opaque); disposeObj(entry.transparent); }
  chunkMeshes.clear();
}

function buildChunkMesh(ck) {
  const parts = ck.split(',');
  const cx = Number(parts[0]), cy = Number(parts[1]), cz = Number(parts[2]);
  const x0 = cx * CHUNK, y0 = cy * CHUNK, z0 = cz * CHUNK;
  const D = getBlockData();
  const blocks = D.blocks;
  // 采样 20×20×20（含 2 格边）到局部数组
  _local.fill(null);
  for (let lz = 0; lz < CH_S; lz++) {
    const wz = z0 + lz - PAD;
    for (let ly = 0; ly < CH_S; ly++) {
      const wy = y0 + ly - PAD;
      for (let lx = 0; lx < CH_S; lx++) {
        const c = cells.get(K(x0 + lx - PAD, wy, wz));
        if (c) _local[lx + ly * CH_S + lz * CH_S * CH_S] = c;
      }
    }
  }
  const oP = [], oN = [], oU = [], oC = [], oI = [];
  const tP = [], tN = [], tU = [], tC = [], tI = [];
  const isSolid = (j) => {
    if (j < 0 || j >= CH_L) return 0;
    const n = _local[j];
    if (!n) return 0;
    const NB = blocks[n.b];
    return NB && !NB.transparent && !NB.fluid ? 1 : 0;
  };
  let any = false;
  for (let lz = PAD; lz < PAD + CHUNK; lz++) {
    for (let ly = PAD; ly < PAD + CHUNK; ly++) {
      const wy = y0 + ly - PAD;
      for (let lx = PAD; lx < PAD + CHUNK; lx++) {
        const idx = lx + ly * CH_S + lz * CH_S * CH_S;
        const c = _local[idx];
        if (!c) continue;
        const B = blocks[c.b];
        if (!B) continue;
        any = true;
        const trans = !!(B.transparent || B.fluid);
        const rot = (c.r || 0) & 3;
        const rotMap = ROT_FACE[rot];
        const wx = x0 + lx - PAD, wz = z0 + lz - PAD;
        const emissive = B.emissive && (B.emissive[0] || B.emissive[1] || B.emissive[2]);
        for (let f = 0; f < 6; f++) {
          const F = FACES[f];
          const nIdx = idx + F.dir[0] + F.dir[1] * CHUNK_STRIDE[1] + F.dir[2] * CHUNK_STRIDE[2];
          const nb = _local[nIdx];
          if (nb) {
            const NB = blocks[nb.b];
            if (NB) {
              const nbTrans = !!(NB.transparent || NB.fluid);
              if (!nbTrans) continue;                                  // 邻格不透明 → 被挡住
              if (nb.b === c.b && ((nb.r || 0) & 3) === rot) continue; // 同种透明方块相接不画
            }
          }
          const slot = rotMap ? rotMap[F.slot] : F.slot;
          const tile = B.faces ? (B.faces[slot] ?? 0) : 0;
          const rect = tileRect(tile);
          const P = trans ? tP : oP, N = trans ? tN : oN, U = trans ? tU : oU, C = trans ? tC : oC, I = trans ? tI : oI;
          const base = P.length / 3;
          const tint = FACE_TINT[f];
          let ao0 = 1, ao1 = 1, ao2 = 1, ao3 = 1;
          if (!emissive) {
            const offs = AO_OFFS[f];
            const a = [];
            for (let v = 0; v < 4; v++) {
              const o1 = offs[v][0], o2 = offs[v][1], od = offs[v][2];
              const s1 = isSolid(nIdx + o1[0] + o1[1] * CHUNK_STRIDE[1] + o1[2] * CHUNK_STRIDE[2]);
              const s2 = isSolid(nIdx + o2[0] + o2[1] * CHUNK_STRIDE[1] + o2[2] * CHUNK_STRIDE[2]);
              const s3 = isSolid(nIdx + od[0] + od[1] * CHUNK_STRIDE[1] + od[2] * CHUNK_STRIDE[2]);
              a.push(s1 && s2 ? 0 : 3 - (s1 + s2 + s3));
            }
            ao0 = AO_LUM[a[0]]; ao1 = AO_LUM[a[1]]; ao2 = AO_LUM[a[2]]; ao3 = AO_LUM[a[3]];
          }
          const aos = [ao0, ao1, ao2, ao3];
          for (let v = 0; v < 4; v++) {
            const co = F.corners[v];
            P.push(wx + co[0], wy + co[1], wz + co[2]);
            N.push(F.dir[0], F.dir[1], F.dir[2]);
            const uv = F.uv[v];
            U.push(uv[0] < 0.5 ? rect.u0 : rect.u1, uv[1] < 0.5 ? rect.vBot : rect.vTop);
            const lum = emissive ? 1.0 : tint * aos[v];
            C.push(lum, lum, lum);
          }
          I.push(base, base + 1, base + 2, base, base + 2, base + 3);
        }
      }
    }
  }
  const old = chunkMeshes.get(ck);
  if (old) { disposeObj(old.opaque); disposeObj(old.transparent); chunkMeshes.delete(ck); }
  if (!any) return;
  const entry = { opaque: null, transparent: null };
  if (oP.length) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(oP, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(oN, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(oU, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(oC, 3));
    geo.setIndex(oI);
    geo.computeBoundingSphere();
    entry.opaque = new THREE.Mesh(geo, opaqueMat);
    chunkRoot.add(entry.opaque);
  }
  if (tP.length) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(tP, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(tN, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(tU, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(tC, 3));
    geo.setIndex(tI);
    geo.computeBoundingSphere();
    entry.transparent = new THREE.Mesh(geo, transparentMat);
    entry.transparent.renderOrder = 2;
    chunkRoot.add(entry.transparent);
  }
  chunkMeshes.set(ck, entry);
}

/** 全量重建（载入时） */
function rebuildMeshes() {
  if (!scene3d || !chunkRoot) return;
  clearChunks();
  const cks = new Set();
  for (const key of cells.keys()) {
    const [x, y, z] = parseK(key);
    cks.add(Math.floor(x / CHUNK) + ',' + Math.floor(y / CHUNK) + ',' + Math.floor(z / CHUNK));
  }
  for (const ck of cks) buildChunkMesh(ck);
  updateStats();
}

/** 增量重建（编辑后）：只重建被改动格所在的分块及跨界邻居 */
function rebuildDirtyChunks() {
  if (!chunkRoot || !touchedKeys.size) { touchedKeys.clear(); return; }
  const cks = new Set();
  for (const key of touchedKeys) {
    const [x, y, z] = parseK(key);
    const cx = Math.floor(x / CHUNK), cy = Math.floor(y / CHUNK), cz = Math.floor(z / CHUNK);
    cks.add(cx + ',' + cy + ',' + cz);
    const lx = x - cx * CHUNK, ly = y - cy * CHUNK, lz = z - cz * CHUNK;
    if (lx === 0) cks.add((cx - 1) + ',' + cy + ',' + cz);
    if (lx === CHUNK - 1) cks.add((cx + 1) + ',' + cy + ',' + cz);
    if (ly === 0) cks.add(cx + ',' + (cy - 1) + ',' + cz);
    if (ly === CHUNK - 1) cks.add(cx + ',' + (cy + 1) + ',' + cz);
    if (lz === 0) cks.add(cx + ',' + cy + ',' + (cz - 1));
    if (lz === CHUNK - 1) cks.add(cx + ',' + cy + ',' + (cz + 1));
  }
  touchedKeys.clear();
  for (const ck of cks) buildChunkMesh(ck);
}

/* ------------------------------- 场景数据结构 ------------------------------- */

function applyLayout(layout) {
  cells = new Map();
  for (const reg of layout?.regions || []) {
    const [x0, y0, z0] = reg.min, [x1, y1, z1] = reg.max;
    const vol = (x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1);
    if (vol <= 0 || vol > 400000) continue;
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
      const k = K(x, y, z);
      if (reg.block == null) cells.delete(k);
      else cells.set(k, { b: reg.block, r: reg.rotation || 0 });
    }
  }
  for (const c of layout?.blocks || []) {
    const [x, y, z] = c.position;
    const k = K(x, y, z);
    if (c.block == null) cells.delete(k);
    else cells.set(k, { b: c.block, r: c.rotation || 0 });
  }
}

function serializeCells() {
  const byYZ = new Map();
  for (const [key, c] of cells) {
    const [x, y, z] = parseK(key);
    const gk = y + ',' + z;
    let list = byYZ.get(gk);
    if (!list) { list = []; byYZ.set(gk, list); }
    list.push([x, c.b, c.r || 0]);
  }
  const regions = [];
  for (const [gk, list] of byYZ) {
    const [y, z] = gk.split(',').map(Number);
    list.sort((a, b) => a[0] - b[0]);
    let start = list[0], prev = list[0];
    for (let i = 1; i <= list.length; i++) {
      const cur = list[i];
      const merged = cur && cur[0] === prev[0] + 1 && cur[1] === start[1] && cur[2] === start[2];
      if (merged) { prev = cur; continue; }
      const reg = { min: [start[0], y, z], max: [prev[0], y, z], block: start[1] };
      if (start[2]) reg.rotation = start[2];
      regions.push(reg);
      if (cur) { start = cur; prev = cur; }
    }
  }
  regions.sort((a, b) => a.min[1] - b.min[1] || a.min[2] - b.min[2] || a.min[0] - b.min[0]);
  return { regions, blocks: [] };
}

/* ------------------------------ 撤销 / 重做（增量） ------------------------------ */

function pushUndo() { editTx = new Map(); }
function recordOld(k) {
  touchedKeys.add(k);
  if (!editTx) return;
  if (!editTx.has(k)) { const c = cells.get(k); editTx.set(k, c ? { b: c.b, r: c.r || 0 } : null); }
}
function commitEdit() {
  if (!editTx) return;
  const changes = [];
  for (const [k, old] of editTx) {
    const cur = cells.get(k) || null;
    const neu = cur ? { b: cur.b, r: cur.r || 0 } : null;
    const ob = old ? old.b : null, nb = neu ? neu.b : null;
    if (ob === nb && ((old && old.r) || 0) === ((neu && neu.r) || 0)) continue;
    changes.push({ k, old, neu });
    touchedKeys.add(k);
  }
  editTx = null;
  if (changes.length) {
    undoStack.push(changes);
    if (undoStack.length > 120) undoStack.shift();
    redoStack = [];
  }
}
function applyChangeList(changes, to) {
  const inv = [];
  for (const ch of changes) {
    const cur = cells.get(ch.k) || null;
    inv.push({ k: ch.k, old: cur ? { b: cur.b, r: cur.r || 0 } : null, neu: to === 'old' ? ch.old : ch.neu });
    const v = ch[to];
    if (v) cells.set(ch.k, { b: v.b, r: v.r || 0 }); else cells.delete(ch.k);
    touchedKeys.add(ch.k);
  }
  return inv;
}
function afterHistory() {
  dirty = true;
  rebuildDirtyChunks();
  updateStats();
  setSaveState('未保存…', true);
  scheduleSave();
}
function undo() {
  if (!undoStack.length) { toast('没有可撤销的操作'); return; }
  redoStack.push(applyChangeList(undoStack.pop(), 'old'));
  afterHistory();
  toast('已撤销');
}
function redo() {
  if (!redoStack.length) { toast('没有可重做的操作'); return; }
  undoStack.push(applyChangeList(redoStack.pop(), 'neu'));
  afterHistory();
  toast('已重做');
}

/* --------------------------------- 方块操作 --------------------------------- */

function worldLimits() {
  if (mapMode && mapDims) return { min: [0, 0, 0], max: [mapDims.sx, mapDims.sy, mapDims.sz] }; // max 为开区间
  return { min: [-96, 0, -96], max: [97, 128, 97] };
}
function inBounds([x, y, z]) {
  const { min, max } = worldLimits();
  return x >= min[0] && x < max[0] && y >= min[1] && y < max[1] && z >= min[2] && z < max[2];
}
function setBlock(pos, block, rot) {
  if (!inBounds(pos)) return;
  const k = K(...pos);
  const old = cells.get(k);
  if (old && old.b === block && (old.r || 0) === (rot || 0)) return;
  recordOld(k);
  cells.set(k, { b: block, r: rot || 0 });
}
function delBlock(pos) {
  const k = K(...pos);
  if (!cells.has(k)) return false;
  recordOld(k);
  cells.delete(k);
  return true;
}
function fillBox(a, b2, block, rot) {
  const mn = [Math.min(a[0], b2[0]), Math.min(a[1], b2[1]), Math.min(a[2], b2[2])];
  const mx = [Math.max(a[0], b2[0]), Math.max(a[1], b2[1]), Math.max(a[2], b2[2])];
  const vol = (mx[0] - mn[0] + 1) * (mx[1] - mn[1] + 1) * (mx[2] - mn[2] + 1);
  if (vol > 120000) { toast('框选区域太大（>12 万格）', 'err'); return false; }
  for (let x = mn[0]; x <= mx[0]; x++) for (let y = mn[1]; y <= mx[1]; y++) for (let z = mn[2]; z <= mx[2]; z++) {
    if (!inBounds([x, y, z])) continue;
    const k = K(x, y, z);
    recordOld(k);
    cells.set(k, { b: block, r: rot || 0 });
  }
  return true;
}

/* --------------------------------- 鼠标交互（DDA 体素拾取） --------------------------------- */

function pickAt(clientX, clientY) {
  const rect = canvasEl.getBoundingClientRect();
  pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  const o = raycaster.ray.origin, d = raycaster.ray.direction;
  const { min, max } = worldLimits();
  // 1) 射线 × 体素世界包围盒
  let tmin = 0, tmax = Infinity;
  let ok = true;
  for (let a = 0; a < 3; a++) {
    const oa = a === 0 ? o.x : a === 1 ? o.y : o.z;
    const da = a === 0 ? d.x : a === 1 ? d.y : d.z;
    if (Math.abs(da) < 1e-9) { if (oa < min[a] || oa > max[a]) { ok = false; break; } continue; }
    let t1 = (min[a] - oa) / da, t2 = (max[a] - oa) / da;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    if (t1 > tmin) tmin = t1;
    if (t2 < tmax) tmax = t2;
    if (tmin > tmax) { ok = false; break; }
  }
  if (ok && tmax >= 0) {
    // 2) 3D DDA 步进
    const t0 = tmin + 1e-4;
    let ix = Math.floor(o.x + d.x * t0), iy = Math.floor(o.y + d.y * t0), iz = Math.floor(o.z + d.z * t0);
    ix = Math.min(max[0] - 1, Math.max(min[0], ix));
    iy = Math.min(max[1] - 1, Math.max(min[1], iy));
    iz = Math.min(max[2] - 1, Math.max(min[2], iz));
    const stepX = d.x > 0 ? 1 : -1, stepY = d.y > 0 ? 1 : -1, stepZ = d.z > 0 ? 1 : -1;
    const tDeltaX = Math.abs(1 / (d.x || 1e-12)), tDeltaY = Math.abs(1 / (d.y || 1e-12)), tDeltaZ = Math.abs(1 / (d.z || 1e-12));
    let tMaxX = d.x !== 0 ? (d.x > 0 ? (ix + 1 - o.x) : (o.x - ix)) * tDeltaX : Infinity;
    let tMaxY = d.y !== 0 ? (d.y > 0 ? (iy + 1 - o.y) : (o.y - iy)) * tDeltaY : Infinity;
    let tMaxZ = d.z !== 0 ? (d.z > 0 ? (iz + 1 - o.z) : (o.z - iz)) * tDeltaZ : Infinity;
    let normal = [0, 1, 0];
    {
      const ax = Math.abs(d.x), ay = Math.abs(d.y), az = Math.abs(d.z);
      if (ax >= ay && ax >= az) normal = [-stepX, 0, 0];
      else if (ay >= az) normal = [0, -stepY, 0];
      else normal = [0, 0, -stepZ];
    }
    let guard = 4096;
    while (guard-- > 0) {
      if (ix < min[0] || ix >= max[0] || iy < min[1] || iy >= max[1] || iz < min[2] || iz >= max[2]) break;
      const c = cells.get(K(ix, iy, iz));
      if (c) return { cell: [ix, iy, iz], normal, block: c.b };
      if (tMaxX < tMaxY && tMaxX < tMaxZ) { ix += stepX; tMaxX += tDeltaX; normal = [-stepX, 0, 0]; }
      else if (tMaxY < tMaxZ) { iy += stepY; tMaxY += tDeltaY; normal = [0, -stepY, 0]; }
      else { iz += stepZ; tMaxZ += tDeltaZ; normal = [0, 0, -stepZ]; }
    }
  }
  // 3) 地面 y=0
  if (Math.abs(d.y) > 1e-6) {
    const t = -o.y / d.y;
    if (t > 0) {
      const gx = Math.floor(o.x + d.x * t), gz = Math.floor(o.z + d.z * t);
      if (gx >= min[0] && gx < max[0] && gz >= min[2] && gz < max[2]) {
        return { cell: null, normal: [0, 1, 0], ground: [gx, 0, gz] };
      }
    }
  }
  return null;
}

function computeHover(p) {
  if (!p) return null;
  const target = p.cell
    ? [p.cell[0] + p.normal[0], p.cell[1] + p.normal[1], p.cell[2] + p.normal[2]]
    : p.ground;
  return { cell: p.cell, normal: p.normal, target, block: p.block };
}

function updateHoverVisual(clientX, clientY) {
  let p = null;
  if (clientX !== undefined) p = computeHover(pickAt(clientX, clientY));
  hoverState = p;
  if (!p || !scene) {
    ghost.visible = ghostEdges.visible = hoverOutline.visible = false;
    if (statusPos) statusPos.textContent = '—';
    return;
  }
  // 悬停线框
  if (p.cell) {
    hoverOutline.visible = true;
    hoverOutline.position.set(p.cell[0] + 0.5, p.cell[1] + 0.5, p.cell[2] + 0.5);
  } else hoverOutline.visible = false;

  // 幽灵方块
  let gpos = null, gscale = null;
  if (tool === 'place') gpos = p.target;
  else if (tool === 'paint' || tool === 'erase') gpos = p.cell || null;
  else if (tool === 'box') {
    if (boxStart) {
      const a = boxStart, b = p.target;
      const mn = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])];
      const mx = [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])];
      gpos = [(mn[0] + mx[0]) / 2 + 0.5, (mn[1] + mx[1]) / 2 + 0.5, (mn[2] + mx[2]) / 2 + 0.5];
      gscale = [mx[0] - mn[0] + 1, mx[1] - mn[1] + 1, mx[2] - mn[2] + 1];
    } else gpos = p.target;
  }
  if (gpos) {
    ghost.visible = ghostEdges.visible = true;
    ghost.position.set(gpos[0] + 0.5, gpos[1] + 0.5, gpos[2] + 0.5);
    ghostEdges.position.copy(ghost.position);
    const s = gscale || [1, 1, 1];
    ghost.scale.set(s[0], s[1], s[2]);
    ghostEdges.scale.set(s[0], s[1], s[2]);
    ghost.material.color.set(tool === 'erase' ? 0xff5d6c : 0xffffff);
    ghostEdges.material.color.set(tool === 'erase' ? 0xff8a94 : 0xf2b23e);
  } else { ghost.visible = ghostEdges.visible = false; }

  if (p.cell) {
    const c = cells.get(K(...p.cell));
    statusPos.innerHTML = `x <b>${p.cell[0]}</b> y <b>${p.cell[1]}</b> z <b>${p.cell[2]}</b> · ${c ? blockZh(c.b) : blockZh(p.block)}`;
    if (statusStat) statusStat.textContent = blockZh(c ? c.b : p.block);
  } else if (p.target) {
    statusPos.innerHTML = `地面 x <b>${p.target[0]}</b> z <b>${p.target[2]}</b>`;
  }
}

function handleClick(clientX, clientY, button) {
  if (!scene) return;
  const p = computeHover(pickAt(clientX, clientY));
  if (!p) return;
  if (button === 2) {
    if (tool === 'box') { boxStart = null; updateHoverVisual(clientX, clientY); return; }
    const c = p.cell || (p.ground ? [p.ground[0], 0, p.ground[2]] : null);
    if (c && cells.has(K(...c))) { pushUndo(); delBlock(c); markChanged(); }
    return;
  }
  if (button !== 0) return;
  if (tool === 'place') {
    if (inBounds(p.target)) { pushUndo(); setBlock(p.target, selectedBlock, rotation); markChanged(); }
    else toast('超出可搭建范围', 'err');
  } else if (tool === 'erase') {
    const c = p.cell || (p.ground ? [p.ground[0], 0, p.ground[2]] : null);
    if (c && cells.has(K(...c))) { pushUndo(); delBlock(c); markChanged(); }
  } else if (tool === 'paint') {
    const c = p.cell || (p.ground ? [p.ground[0], 0, p.ground[2]] : null);
    if (c && cells.has(K(...c))) { pushUndo(); setBlock(c, selectedBlock, rotation); markChanged(); }
  } else if (tool === 'pick') {
    if (p.cell) { const c = cells.get(K(...p.cell)); if (c) selectBlock(c.b); }
  } else if (tool === 'box') {
    if (!boxStart) {
      boxStart = p.target.slice();
      updateHoverVisual(clientX, clientY);
    } else {
      const a = boxStart, b = p.target;
      boxStart = null;
      pushUndo();
      if (fillBox(a, b, selectedBlock, rotation)) markChanged();
      updateHoverVisual(clientX, clientY);
    }
  }
}

function bindCanvasEvents() {
  canvasEl.addEventListener('pointerdown', (e) => {
    downInfo = { x: e.clientX, y: e.clientY, button: e.button };
  });
  canvasEl.addEventListener('pointerup', (e) => {
    if (!downInfo) return;
    const moved = Math.hypot(e.clientX - downInfo.x, e.clientY - downInfo.y);
    const button = downInfo.button;
    downInfo = null;
    if (moved > 6) { updateHoverVisual(e.clientX, e.clientY); return; }
    handleClick(e.clientX, e.clientY, button);
    updateHoverVisual(e.clientX, e.clientY);
  });
  canvasEl.addEventListener('pointermove', (e) => { updateHoverVisual(e.clientX, e.clientY); });
  canvasEl.addEventListener('pointerleave', () => { hoverState = null; ghost.visible = ghostEdges.visible = hoverOutline.visible = false; });
  canvasEl.addEventListener('contextmenu', (e) => e.preventDefault());
  canvasEl.addEventListener('wheel', () => { if (visible) updateHoverVisual(); }, { passive: true });
}

function bindStaticEvents() {
  bindCanvasEvents();
  $('palette-search').addEventListener('input', (e) => { paletteQuery = e.target.value.trim().toLowerCase(); renderPaletteGrid(); });
  window.addEventListener('keydown', (e) => {
    if (!visible || !scene) return;
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveScene(true); return; }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo(); else undo();
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    const tk = Object.keys(TOOL_INFO).find((t) => TOOL_INFO[t].key === k);
    if (tk) { setTool(tk); return; }
    if (k === 'r') { rotation = (rotation + 1) % 4; updateRotPill(); if (hoverState) updateHoverVisual(); return; }
    if (k === 'escape') { boxStart = null; if (hoverState) updateHoverVisual(); return; }
  });
}

function updateRotPill() {
  if (statusRot) statusRot.textContent = `朝向 ${rotation * 90}°`;
  const btn = document.getElementById('tb-rotate');
  if (btn) btn.title = `当前方块旋转 ${rotation * 90}°（按 R 切换）`;
}

function setTool(t) {
  tool = t;
  boxStart = null;
  document.querySelectorAll('#builder-toolbar .tool-btn[data-tool]').forEach((b) => b.classList.toggle('active', b.dataset.tool === t));
  if (helpEl) helpEl.innerHTML = `<b>${TOOL_INFO[t].label}</b>　${TOOL_INFO[t].help}<br/>左键操作 · 拖拽旋转视角 · 滚轮缩放 · 右键拖拽平移`;
  canvasEl && (canvasEl.style.cursor = t === 'pick' ? 'copy' : 'crosshair');
  updateRotPill();
}

/* --------------------------------- 调色板 UI -------------------------------- */

function buildPalette() {
  const cats = blockCategories();
  const chipsEl = $('palette-cats');
  clear(chipsEl);
  const order = ['all', 'nature', 'structure', 'color', 'light', 'element', 'letter', 'number', 'symbol', 'food'];
  for (const c of order) {
    if (!cats[c]) continue;
    chipsEl.append(h('button', {
      class: 'chip' + (c === paletteCat ? ' active' : ''), dataset: { cat: c },
      onclick: () => { paletteCat = c; chipsEl.querySelectorAll('.chip').forEach((x) => x.classList.toggle('active', x.dataset.cat === c)); renderPaletteGrid(); },
    }, `${CATEGORY_LABELS[c] || c} ${cats[c]}`));
  }
  renderPaletteGrid();
}

function renderPaletteGrid() {
  const D = getBlockData();
  const grid = $('palette-grid');
  clear(grid);
  const names = Object.keys(D.blocks).filter((n) => n !== 'air').filter((n) => {
    const B = D.blocks[n];
    if (paletteCat !== 'all' && (B.category || 'other') !== paletteCat) return false;
    if (paletteQuery) {
      const zh = String(B.zh || '').toLowerCase();
      if (!n.toLowerCase().includes(paletteQuery) && !zh.includes(paletteQuery)) return false;
    }
    return true;
  });
  const CAT_ORDER = ['nature', 'structure', 'color', 'light', 'element', 'food', 'letter', 'number', 'symbol'];
  const catIdx = (n) => { const i = CAT_ORDER.indexOf(D.blocks[n].category); return i < 0 ? 99 : i; };
  names.sort((a, b) => catIdx(a) - catIdx(b) || String(D.blocks[a].zh || a).localeCompare(String(D.blocks[b].zh || b), 'zh-Hans-CN'));
  $('palette-count').textContent = `${names.length} 种`;
  const frag = document.createDocumentFragment();
  for (const name of names) {
    const B = D.blocks[name];
    const c = document.createElement('canvas');
    c.width = 46; c.height = 46;
    drawBlockThumb(c, name);
    const btn = h('button', {
      class: 'block-item' + (name === selectedBlock ? ' active' : ''), title: `${B.zh || name} · ${name}`, dataset: { block: name },
      onclick: () => selectBlock(name),
    }, c, h('span', { class: 'bn' }, B.zh || name));
    frag.append(btn);
  }
  grid.append(frag);
}

function selectBlock(name) {
  selectedBlock = name;
  document.querySelectorAll('#palette-grid .block-item').forEach((b) => b.classList.toggle('active', b.dataset.block === name));
  updateCurBlockCard();
}

function updateCurBlockCard() {
  const card = document.getElementById('cur-block-canvas');
  if (card) drawBlockThumb(card, selectedBlock);
  const nm = document.getElementById('cur-block-name');
  if (nm) { nm.textContent = blockZh(selectedBlock); nm.title = selectedBlock; }
  const ct = document.getElementById('cur-block-cat');
  if (ct) {
    const B = getBlockData()?.blocks?.[selectedBlock];
    ct.textContent = [CATEGORY_LABELS[B?.category] || B?.category || '', selectedBlock, B?.transparent ? '透明' : B?.fluid ? '流体' : ''].filter(Boolean).join(' · ');
  }
}

/* --------------------------------- 工具栏 UI -------------------------------- */

function renderToolbar() {
  clear(toolbarEl);
  if (!mapMode) {
    const sceneSel = h('select', { class: 'input scene-select', id: 'scene-select', title: '切换场景', onchange: (e) => loadScene(e.target.value) });
    toolbarEl.append(sceneSel);
    toolbarEl.append(
      h('button', { class: 'icon-btn', onclick: () => createNewScene(), title: '新建方块场景' }, icon('plus', 13)),
      h('button', { class: 'icon-btn', id: 'tb-del-scene', title: '删除当前场景', onclick: () => deleteCurrentScene() }, icon('trash', 12)),
    );
  }
  toolbarEl.append(h('div', { class: 'tb-sep' }));
  for (const [t, info] of Object.entries(TOOL_INFO)) {
    toolbarEl.append(h('button', { class: 'tool-btn', dataset: { tool: t }, onclick: () => setTool(t), title: info.help }, icon(info.icon, 13), h('span', null, info.label)));
  }
  toolbarEl.append(h('div', { class: 'tb-sep' }));
  toolbarEl.append(
    h('button', { class: 'icon-btn', id: 'tb-undo', onclick: () => undo(), title: '撤销 (⌘Z)' }, icon('undo', 13)),
    h('button', { class: 'icon-btn', id: 'tb-redo', onclick: () => redo(), title: '重做 (⇧⌘Z)' }, icon('redo', 13)),
    h('button', { class: 'tool-btn', id: 'tb-rotate', onclick: () => { rotation = (rotation + 1) % 4; updateRotPill(); if (hoverState) updateHoverVisual(); }, title: '旋转当前方块 (R)' }, icon('rotate', 13), h('span', null, '旋转')),
  );
  if (!mapMode) {
    toolbarEl.append(h('div', { class: 'tb-sep' }),
      h('button', { class: 'tool-btn', onclick: () => fillGround(), title: '用当前方块铺一块 33×33 地面（y=0）' }, icon('layers', 13), h('span', null, '铺地面')),
    );
  }
  toolbarEl.append(
    h('div', { class: 'tb-sep' }),
    h('button', { class: 'tool-btn', onclick: () => resetView(), title: '重置相机' }, icon('target', 13), h('span', null, '重置视角')),
  );
  if (mapMode) {
    toolbarEl.append(
      h('div', { class: 'tb-sep' }),
      h('button', { class: 'btn sm run-btn', id: 'tb-run', onclick: () => runtimeView.enter(), title: '运行地图：主控玩家进入地图实际游玩（脚本 / 界面 / 天气 / 背景音乐全生效，Esc 菜单退出）' }, icon('play', 12), h('span', null, '运行')),
    );
  }
  toolbarEl.append(h('div', { class: 'spacer' }));
  toolbarEl.append(
    h('button', { class: 'btn sm accent', onclick: () => saveScene(true), title: mapMode ? '保存回 map/voxel-sparse.gz (⌘S)' : '保存 (⌘S)' }, '保存'),
    h('span', { id: 'builder-save-state' }, ''),
  );
  setTool(tool);
}

function renderSceneOptions() {
  const sel = document.getElementById('scene-select');
  if (!sel) return;
  clear(sel);
  if (!scenes.length) { sel.append(h('option', { value: '' }, '（无场景）')); return; }
  for (const s of scenes) sel.append(h('option', { value: s.file, selected: s.file === currentFile }, s.name || s.id));
  sel.disabled = !!mapMode;
}

function setSaveState(text, isDirty) {
  const el = document.getElementById('builder-save-state');
  if (!el) return;
  el.textContent = text;
  el.classList.toggle('dirty', !!isDirty);
}

/* --------------------------------- 侧边面板 -------------------------------- */

function statRow(label, value) {
  return h('div', { class: 'stat-row' }, h('span', null, label), h('b', null, value));
}

function renderSide() {
  clear(sideEl);
  // 当前方块
  sideEl.append(h('div', { class: 'side-section' },
    h('div', { class: 'title' }, '当前方块'),
    h('div', { class: 'cur-block' },
      h('canvas', { id: 'cur-block-canvas', width: 38, height: 38 }),
      h('div', null, h('div', { class: 'n', id: 'cur-block-name' }, selectedBlock), h('div', { class: 'c', id: 'cur-block-cat' }, '')),
    ),
  ));
  updateCurBlockCard();

  if (!scene) return;

  // 1.10.0：Box3 导入工程（.boxproject）来源信息
  if (project?.map?.box3Import) {
    const bm = project.map;
    sideEl.append(h('div', { class: 'side-section' },
      h('div', { class: 'title' }, 'Box3 导入来源'),
      statRow('地图', bm.displayName || scene.name),
      statRow('地图 ID', bm.mapId || '—'),
      statRow('原始尺寸', Array.isArray(bm.shape) ? bm.shape.join(' × ') : '—'),
      statRow('方块数量', (bm.voxels || 0).toLocaleString()),
      statRow('方块种类', String(bm.distinct || 0)),
      h('div', { style: { color: 'var(--text-faint)', fontSize: '11px', marginTop: '8px', lineHeight: 1.6 } }, '来源 .boxproject：地形已转为可编辑方块场景；音乐 / 界面 / 天气 / 模型在对应页签查看；这里的编辑会保存到 src/scenes/<id>.scene.json。'),
    ));
  }

  if (mapMode && mapMeta) {
    // 地图信息
    sideEl.append(h('div', { class: 'side-section' },
      h('div', { class: 'title' }, '地图信息'),
      statRow('名称', mapMeta.displayName || scene.name),
      statRow('尺寸', mapDims ? `${mapDims.sx} × ${mapDims.sy} × ${mapDims.sz}` : '—'),
      statRow('导出时间', mapMeta.exportTime ? String(mapMeta.exportTime).slice(0, 10) : '—'),
      statRow('地图 ID', mapMeta.mapId || '—'),
      h('div', { style: { color: 'var(--text-faint)', fontSize: '11px', marginTop: '8px', lineHeight: 1.6 } }, '神岛地图导出包 · 编辑内容直接写回 voxel-sparse.gz'),
    ));
    const stats = h('div', { class: 'side-section' },
      h('div', { class: 'title' }, '搭建统计'),
      h('div', { class: 'stat-list', id: 'builder-stat-list' }),
    );
    sideEl.append(stats);
    sideEl.append(h('div', { class: 'side-section' },
      h('div', { class: 'title' }, '地图文件'),
      h('div', { style: { color: 'var(--text-faint)', fontSize: '11.5px', fontFamily: 'var(--mono)', marginBottom: '8px', wordBreak: 'break-all' } }, 'map/voxel-sparse.gz'),
      h('div', { style: { display: 'flex', gap: '6px' } },
        h('button', { class: 'btn sm ghost', style: { flex: 1 }, onclick: () => resetView() }, icon('target', 12), h('span', null, '回到全景')),
      ),
    ));
    updateStats();
    if (spawnMarker) spawnMarker.visible = false;
    return;
  }

  // 场景设置
  const cfg = scene.config || (scene.config = {});
  cfg.environment = cfg.environment || {};
  const spawn = Array.isArray(cfg.spawn) ? cfg.spawn : (cfg.spawn = [0.5, 2.2, 5.5]);
  const numInput = (val, step, onchange) => h('input', { class: 'input', type: 'number', value: val, step, onchange: (e) => { onchange(Number(e.target.value)); markDirtyOnly(); } });
  const yawDeg = Math.round(((cfg.yaw || 0) * 180 / Math.PI) % 360);
  const tod = typeof cfg.environment.timeOfDay === 'number' ? cfg.environment.timeOfDay : 0.35;
  sideEl.append(h('div', { class: 'side-section' },
    h('div', { class: 'title' }, '场景设置'),
    h('div', { class: 'side-row' }, h('label', null, '名称'), h('input', { class: 'input', value: scene.name || '', onchange: (e) => { scene.name = e.target.value.trim() || scene.id; markDirtyOnly(); renderSceneOptions(); if (!scenes.find((s) => s.file === currentFile)) return; scenes.find((s) => s.file === currentFile).name = scene.name; renderSceneOptions(); } })),
    h('div', { class: 'side-row' }, h('label', null, '出生点'), h('input', { class: 'input', type: 'number', step: 0.5, value: spawn[0], onchange: (e) => { cfg.spawn[0] = Number(e.target.value); markDirtyOnly(); } }), h('input', { class: 'input', type: 'number', step: 0.5, value: spawn[1], onchange: (e) => { cfg.spawn[1] = Number(e.target.value); markDirtyOnly(); } }), h('input', { class: 'input', type: 'number', step: 0.5, value: spawn[2], onchange: (e) => { cfg.spawn[2] = Number(e.target.value); markDirtyOnly(); } })),
    h('div', { class: 'side-row' }, h('label', null, '朝向°'), h('input', { class: 'input', type: 'number', step: 15, value: yawDeg, onchange: (e) => { cfg.yaw = Number(e.target.value) * Math.PI / 180; markDirtyOnly(); } })),
    h('div', { class: 'side-row' }, h('label', null, '时间'), h('input', { class: 'input', type: 'range', min: 0, max: 1, step: 0.01, value: tod, oninput: (e) => { cfg.environment.timeOfDay = Number(e.target.value); markDirtyOnly(); } })),
    h('div', { class: 'side-row' }, h('label', null, '视距'), numInput(cfg.range ?? 256, 32, (v) => { cfg.range = v; })),
    h('button', { class: 'btn sm ghost', style: { width: '100%', marginTop: '2px' }, onclick: () => setSpawnFromCursor() }, icon('target', 12), h('span', null, '用光标位置设为出生点')),
  ));

  // 统计
  const stats = h('div', { class: 'side-section' },
    h('div', { class: 'title' }, '搭建统计'),
    h('div', { class: 'stat-list', id: 'builder-stat-list' }),
  );
  sideEl.append(stats);

  // 其他
  sideEl.append(h('div', { class: 'side-section' },
    h('div', { class: 'title' }, '场景文件'),
    h('div', { style: { color: 'var(--text-faint)', fontSize: '11.5px', fontFamily: 'var(--mono)', marginBottom: '8px', wordBreak: 'break-all' } }, currentFile || ''),
    h('div', { style: { display: 'flex', gap: '6px' } },
      h('button', { class: 'btn sm', onclick: () => exportSceneJson() }, '导出 JSON'),
      h('button', { class: 'btn sm danger', onclick: () => clearAllBlocks() }, '清空方块'),
    ),
  ));
  updateStats();
  updateSpawnMarker();
}

function setSpawnFromCursor() {
  if (!scene) return;
  const cfg = scene.config || (scene.config = {});
  cfg.environment = cfg.environment || {};
  let pos;
  if (hoverState?.target) pos = [hoverState.target[0] + 0.5, hoverState.target[1] + 1.1, hoverState.target[2] + 0.5];
  else if (hoverState?.cell) pos = [hoverState.cell[0] + 0.5, hoverState.cell[1] + 1.1, hoverState.cell[2] + 0.5];
  else {
    const t = controls.target;
    pos = [Math.floor(t.x) + 0.5, Math.floor(t.y) + 1.1, Math.floor(t.z) + 0.5];
  }
  const dir = new THREE.Vector3().subVectors(controls.target, camera.position);
  cfg.yaw = Math.atan2(-dir.x, -dir.z);
  cfg.spawn = pos.map((v) => Math.round(v * 10) / 10);
  markDirtyOnly();
  renderSide();
  toast('已把出生点设为 ' + cfg.spawn.join(', '), 'ok');
}

function updateSpawnMarker() {
  if (!spawnMarker) return;
  const sp = scene?.config?.spawn;
  if (Array.isArray(sp) && scene && !mapMode) {
    spawnMarker.visible = true;
    spawnMarker.position.set(sp[0], sp[1] - 0.9, sp[2]);
  } else spawnMarker.visible = false;
}

function updateStats() {
  const totalEl = document.getElementById('builder-stat');
  if (totalEl) totalEl.textContent = `${cells.size.toLocaleString()} ${mapMode ? '体素' : '方块'}`;
  const list = document.getElementById('builder-stat-list');
  if (!list) return;
  const counts = new Map();
  for (const c of cells.values()) counts.set(c.b, (counts.get(c.b) || 0) + 1);
  const sorted = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 10);
  clear(list);
  list.append(statRow(mapMode ? '体素总数' : '方块总数', cells.size.toLocaleString()));
  list.append(statRow('方块种类', String(counts.size)));
  for (const [name, n] of sorted) list.append(statRow(blockZh(name), n.toLocaleString()));
}

/* --------------------------------- 神岛地图 -------------------------------- */

async function gunzipJSON(buf) {
  if (typeof DecompressionStream === 'undefined') throw new Error('当前系统 WebView 不支持 gzip 解压（DecompressionStream）');
  const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
  const text = await new Response(stream).text();
  return JSON.parse(text);
}
async function gzipJSON(obj) {
  if (typeof CompressionStream === 'undefined') throw new Error('当前系统 WebView 不支持 gzip 压缩（CompressionStream）');
  const stream = new Blob([JSON.stringify(obj)]).stream().pipeThrough(new CompressionStream('gzip'));
  return await new Response(stream).arrayBuffer();
}

async function loadMapProject() {
  mapMode = true;
  showLoading('正在读取地图数据…');
  await nextFrame();
  try {
    const meta = await api(`/api/projects/${project.id}/map/meta`);
    const resp = await fetch(`/api/projects/${project.id}/map`);
    if (!resp.ok) throw new Error('读取地图数据失败 (' + resp.status + ')');
    const buf = await resp.arrayBuffer();
    showLoading('正在解析体素…');
    await nextFrame();
    const payload = await gunzipJSON(buf);
    const shape = payload.shape || [256, 64, 256];
    const stride = payload.stride || [1, shape[0], shape[0] * shape[1]];
    mapMeta = meta;
    mapDims = { sx: shape[0], sy: shape[1], sz: shape[2] };
    mapPayloadMeta = { shape, stride, origin: payload.origin || [0, 0, 0], dir: payload.dir || [1, 1, 1] };
    const byId = getBlockData().byId;
    const idxArr = payload.indices || [], dataArr = payload.data || [], rotArr = payload.rot || [];
    const s1 = stride[1] || shape[0], s2 = stride[2] || (shape[0] * shape[1]);
    const newCells = new Map();
    for (let i = 0; i < idxArr.length; i++) {
      const name = byId[dataArr[i]];
      if (!name || name === 'air' || !getBlockData().blocks[name]) continue;
      const idx = idxArr[i];
      const x = idx % s1;
      const y = Math.floor(idx / s1) % shape[1];
      const z = Math.floor(idx / s2);
      newCells.set(K(x, y, z), { b: name, r: rotArr[i] | 0 });
    }
    cells = newCells;
    scene = { id: 'map', name: meta.displayName || project.title || '神岛地图', config: {} };
    currentFile = 'map';
    scenes = [{ file: 'map', id: 'map', name: scene.name }];
    undoStack = []; redoStack = []; editTx = null; touchedKeys.clear(); boxStart = null; dirty = false;
    showEmptyState(false);
    showLoading('正在构建网格（' + cells.size.toLocaleString() + ' 体素）…');
    await nextFrame();
    applyWorldDefaults();
    rebuildMeshes();
    hideLoading();
    renderToolbar();
    renderSceneOptions();
    renderSide();
    resetView();
    setSaveState('已加载 ' + (meta.exportTime ? String(meta.exportTime).slice(0, 10) : ''), false);
  } catch (e) {
    hideLoading();
    toast('加载地图失败：' + (e && e.message ? e.message : e), 'err');
  }
}

async function saveMap(manual) {
  if (!mapMeta || !project || !mapPayloadMeta) return false;
  if (!manual && !dirty) return false;
  if (saving) return false;
  clearTimeout(saveTimer);
  saving = true;
  try {
    setSaveState('保存中…', true);
    const { sx, sy, sz } = mapDims;
    const { shape, stride, origin, dir } = mapPayloadMeta;
    const s1 = stride[1] || sx, s2 = stride[2] || (sx * sy);
    const blocks = getBlockData().blocks;
    const list = [];
    for (const [k, c] of cells) {
      const [x, y, z] = parseK(k);
      const B = blocks[c.b];
      if (!B || typeof B.id !== 'number') continue;
      list.push([x + y * s1 + z * s2, B.id, c.r || 0]);
    }
    list.sort((a, b) => a[0] - b[0]);
    const indices = new Array(list.length), data = new Array(list.length), rot = new Array(list.length);
    for (let i = 0; i < list.length; i++) { indices[i] = list[i][0]; data[i] = list[i][1]; rot[i] = list[i][2]; }
    const gz = await gzipJSON({ shape, origin, dir, stride, indices, data, rot });
    const resp = await fetch(`/api/projects/${project.id}/map`, { method: 'POST', headers: { 'content-type': 'application/gzip' }, body: gz });
    if (!resp.ok) { let msg = 'HTTP ' + resp.status; try { const j = await resp.json(); msg = j.error || msg; } catch { /* ignore */ } throw new Error(msg); }
    const res = await resp.json();
    dirty = false;
    setSaveState('已保存 ' + clockNow(), false);
    if (mapMeta) mapMeta.voxels = res.voxels ?? list.length;
    if (manual) toast(`已保存回 voxel-sparse.gz（${(res.voxels ?? list.length).toLocaleString()} 体素）`, 'ok');
    return true;
  } catch (e) {
    setSaveState('保存失败', true);
    toast('保存失败：' + (e && e.message ? e.message : e), 'err');
    return false;
  } finally {
    saving = false;
  }
}

/* --------------------------------- 场景操作 -------------------------------- */

async function loadScene(file) {
  if (!file || mapMode) return;
  if (dirty) await saveScene(false);
  try {
    const res = await api(`/api/projects/${project.id}/scene?file=${encodeURIComponent(file)}`);
    currentFile = file;
    scene = res.scene;
    scene.layout = scene.layout || { regions: [], blocks: [] };
    scene.config = scene.config || {};
    cells = new Map();
    applyLayout(scene.layout);
    undoStack = []; redoStack = []; editTx = null; touchedKeys.clear(); boxStart = null; dirty = false;
    showEmptyState(false);
    applyWorldDefaults();
    rebuildMeshes();
    renderSceneOptions();
    renderSide();
    resetView();
    setSaveState('已加载', false);
  } catch (e) { toast('加载场景失败：' + e.message, 'err'); }
}

function resetView() {
  if (!controls) return;
  if (mapMode && mapDims) {
    const cx = mapDims.sx / 2, cz = mapDims.sz / 2;
    const r = Math.hypot(mapDims.sx, mapDims.sy, mapDims.sz) * 0.62;
    controls.target.set(cx, Math.min(mapDims.sy, 64) * 0.22, cz);
    camera.position.set(cx + r * 0.86, controls.target.y + r * 0.95, cz + r * 1.16);
    controls.update();
    return;
  }
  let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const key of cells.keys()) {
    const [x, y, z] = parseK(key);
    min = [Math.min(min[0], x), Math.min(min[1], y), Math.min(min[2], z)];
    max = [Math.max(max[0], x), Math.max(max[1], y), Math.max(max[2], z)];
  }
  if (!isFinite(min[0])) { min = [-4, 0, -4]; max = [4, 1, 4]; }
  const cx = (min[0] + max[0]) / 2 + 0.5, cy = (min[1] + max[1]) / 2, cz = (min[2] + max[2]) / 2 + 0.5;
  const radius = Math.max(6, Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) * 0.75);
  controls.target.set(cx, cy, cz);
  camera.position.set(cx + radius * 0.9, cy + radius * 1.05, cz + radius * 1.25);
  controls.update();
}

async function createNewScene() {
  if (mapMode) return;
  const name = await promptModal('新建方块场景', { label: '场景名称', value: '', placeholder: '例如：主城 / 小岛 / 关卡 1', okText: '创建' });
  if (!name) return;
  try {
    const id = 's' + Date.now().toString(36).slice(-5);
    const res = await api(`/api/projects/${project.id}/scene`, { method: 'POST', body: { id, name } });
    scenes.push({ file: res.file, id: res.scene.id, name: res.scene.name });
    app?.onScenesChanged?.(scenes);
    currentFile = res.file;
    await loadScene(res.file);
    toast('已创建场景「' + res.scene.name + '」', 'ok');
  } catch (e) { toast('新建场景失败：' + e.message, 'err'); }
}

async function deleteCurrentScene() {
  if (!currentFile || mapMode) return;
  const ok = await confirmModal('删除场景', `确定删除场景「${scene?.name || currentFile}」吗？\n文件：${currentFile}\n此操作不可撤销。`, '删除');
  if (!ok) return;
  try {
    await api(`/api/projects/${project.id}/scene?file=${encodeURIComponent(currentFile)}`, { method: 'DELETE' });
    scenes = scenes.filter((s) => s.file !== currentFile);
    app?.onScenesChanged?.(scenes);
    dirty = false;
    currentFile = null;
    if (scenes.length) await loadScene(scenes[0].file);
    else { scene = null; cells = new Map(); rebuildMeshes(); renderSide(); renderSceneOptions(); showEmptyState(true); }
    toast('场景已删除', 'ok');
  } catch (e) { toast('删除失败：' + e.message, 'err'); }
}

function markDirtyOnly() {
  dirty = true;
  setSaveState('未保存…', true);
  scheduleSave();
  updateSpawnMarker();
}
function markChanged() {
  dirty = true;
  commitEdit();
  rebuildDirtyChunks();
  updateStats();
  setSaveState('未保存…', true);
  scheduleSave();
}
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => saveScene(false), 1500);
}

async function saveScene(manual) {
  if (mapMode) return saveMap(manual);
  if (!scene || !currentFile || !project) return false;
  clearTimeout(saveTimer);
  try {
    const layout = serializeCells();
    scene.layout = layout;
    const used = new Set();
    for (const key of cells.keys()) { const b = cells.get(key).b; if (b) used.add(b); }
    await api(`/api/projects/${project.id}/scene`, { method: 'PUT', body: { file: currentFile, scene, blocks: [...used] } });
    dirty = false;
    setSaveState('已保存 ' + clockNow(), false);
    if (manual) toast('场景已保存', 'ok');
    return true;
  } catch (e) {
    setSaveState('保存失败', true);
    toast('保存失败：' + e.message, 'err');
    return false;
  }
}

function fillGround() {
  if (!scene || mapMode) return;
  pushUndo();
  for (let x = -16; x <= 16; x++) for (let z = -16; z <= 16; z++) { const k = K(x, 0, z); recordOld(k); cells.set(k, { b: selectedBlock, r: rotation }); }
  markChanged();
  toast('已用 ' + blockZh(selectedBlock) + ' 铺好 33×33 地面（可撤销）', 'ok');
}

async function clearAllBlocks() {
  if (mapMode) return;
  const ok = await confirmModal('清空方块', '确定清空当前场景的所有方块吗？（可以用撤销恢复）', '清空');
  if (!ok) return;
  pushUndo();
  for (const k of cells.keys()) recordOld(k);
  cells.clear();
  markChanged();
}

function exportSceneJson() {
  if (!scene || mapMode) return;
  const data = { ...scene, layout: serializeCells() };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = (scene.id || 'scene') + '.scene.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}