// Vox 模型编辑器（voxa）：体素建模 + 调色板 + 部件 + 保存并调用 boxplay voxa build
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { api, h, clear, toast, confirmModal, showModal, customModal, clockNow } from './api.js';
import { icon } from './icons.js';

const K = (x, y, z) => x + ',' + y + ',' + z;
const CATEGORIES = [
  ['prop', '道具 prop'], ['character', '角色 character'], ['vehicle', '载具 vehicle'],
  ['building', '建筑 building'], ['scene', '场景 scene'], ['other', '其他 other'],
];
const DEFAULT_PALETTE = [
  { id: 1, rgb: [155, 100, 56] }, { id: 2, rgb: [122, 74, 40] }, { id: 3, rgb: [244, 200, 92] },
  { id: 4, rgb: [62, 207, 142] }, { id: 5, rgb: [91, 157, 255] }, { id: 6, rgb: [240, 97, 109] },
  { id: 7, rgb: [236, 238, 244] }, { id: 8, rgb: [40, 44, 56] },
];

let app = null;
let projectId = null;
let models = [];
let model = null;           // { name, label, category, palette:[{id,rgb}], parts:[{id,label,size,voxels:Map}] }
let activePart = 0;
let colorId = 1;
let tool = 'place';
let undoStack = [], redoStack = [];
let dirty = false;
let hoverState = null, downInfo = null;
let initialized = false, visible = false;
let previewURL = null;
let previewTs = 0;

// three
let renderer, scene3d, camera, controls, raycaster, pointer;
let gridHelper, groundPlane, ghost, ghostEdges, hoverOutline, boundsBox;
let partMeshes = [];       // [{ mesh, partIndex }]
let meshList = [];
let dirtyMeshes = true;

// DOM
let wrapEl, canvasEl, sideEl, listEl, emptyEl, helpEl, posEl, statEl;

export const voxaView = {
  async mount(projectData, callbacks) {
    app = callbacks;
    projectId = projectData.project.id;
    models = projectData.voxa || [];
    if (!initialized) initDom();
    renderList();
    if (model) { showEditor(true); renderSide(); dirtyMeshes = true; }
  },
  show() { visible = true; if (initialized && model) resize(); },
  hide() { visible = false; },
  async refresh() { const r = await api(`/api/projects/${projectId}/voxa`); models = r.models || []; renderList(); },
};

/* ------------------------------- DOM & 初始化 ------------------------------- */

function initDom() {
  initialized = true;
  wrapEl = document.getElementById('voxa-canvas-wrap');
  canvasEl = document.getElementById('voxa-canvas');
  sideEl = document.getElementById('voxa-side');
  listEl = document.getElementById('voxa-list');
  emptyEl = document.getElementById('voxa-empty');
  helpEl = document.getElementById('voxa-help');
  posEl = document.getElementById('voxa-pos');
  statEl = document.getElementById('voxa-stat');

  document.getElementById('btn-new-vox').onclick = () => newModelDialog();
  document.getElementById('btn-import-vox').onclick = () => importVox();

  initThree();
  bindEvents();
  renderEmptyState();
}

function renderEmptyState() {
  emptyEl.classList.toggle('hidden', !!model);
  wrapEl.classList.toggle('hidden', !model);
  sideEl.classList.toggle('hidden', !model);
}

async function initThree() {
  renderer = new THREE.WebGLRenderer({ canvas: canvasEl, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  scene3d = new THREE.Scene();
  scene3d.background = new THREE.Color(0x050505);

  camera = new THREE.PerspectiveCamera(45, 1, 0.1, 500);
  camera.position.set(11, 11, 14);
  controls = new OrbitControls(camera, canvasEl);
  controls.enableDamping = true;
  controls.dampingFactor = 0.09;
  controls.maxPolarAngle = Math.PI * 0.495;
  controls.minDistance = 2;
  controls.maxDistance = 120;
  controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };

  scene3d.add(new THREE.HemisphereLight(0xf0f6ff, 0x4a5060, 1.5));
  const sun = new THREE.DirectionalLight(0xffffff, 1.9);
  sun.position.set(14, 26, 12);
  scene3d.add(sun);
  const fill = new THREE.DirectionalLight(0xa9c4ff, 0.5);
  fill.position.set(-16, 8, -14);
  scene3d.add(fill);

  gridHelper = new THREE.GridHelper(64, 64, 0x2f2f2f, 0x181818);
  scene3d.add(gridHelper);
  groundPlane = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshBasicMaterial({ visible: false }));
  groundPlane.rotation.x = -Math.PI / 2;
  scene3d.add(groundPlane);

  hoverOutline = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(1.02, 1.02, 1.02)),
    new THREE.LineBasicMaterial({ color: 0xffffff }),
  );
  hoverOutline.visible = false;
  scene3d.add(hoverOutline);

  ghost = new THREE.Mesh(new THREE.BoxGeometry(1.001, 1.001, 1.001), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, depthWrite: false }));
  ghost.visible = false;
  scene3d.add(ghost);
  ghostEdges = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1.02, 1.02, 1.02)), new THREE.LineBasicMaterial({ color: 0x8ec5ff }));
  ghostEdges.visible = false;
  scene3d.add(ghostEdges);

  boundsBox = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), new THREE.LineBasicMaterial({ color: 0x4f7fe0, transparent: true, opacity: 0.65 }));
  boundsBox.visible = false;
  scene3d.add(boundsBox);

  raycaster = new THREE.Raycaster();
  pointer = new THREE.Vector2();
  new ResizeObserver(() => { if (visible && model) resize(); }).observe(wrapEl);
  animate();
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
  if (!visible || !model) return;
  controls.update();
  if (dirtyMeshes) { rebuildMeshes(); dirtyMeshes = false; }
  renderer.render(scene3d, camera);
}

/* ---------------------------------- 模型工具 -------------------------------- */

function newPartId() {
  let i = model.parts.length + 1;
  const ids = new Set(model.parts.map((p) => p.id));
  while (ids.has('part' + i)) i++;
  return 'part' + i;
}
function colorOf(id) {
  const c = model.palette.find((p) => p.id === id);
  return c ? c.rgb : [255, 0, 255];
}
function ensureColorId() {
  if (!model.palette.find((p) => p.id === colorId)) colorId = model.palette[0]?.id ?? 1;
}
function getPart(i = activePart) { return model?.parts[i] || null; }
function partOffsetXZ(part) { return [-part.size[0] / 2, -part.size[2] / 2]; }

function snapshot() {
  return JSON.stringify(model.parts.map((p) => ({ id: p.id, label: p.label, size: p.size, voxels: [...p.voxels] })));
}
function restore(snap) {
  const parts = JSON.parse(snap);
  model.parts = parts.map((p) => ({ ...p, voxels: new Map(p.voxels) }));
  if (activePart >= model.parts.length) activePart = 0;
}
function pushUndo() {
  undoStack.push(snapshot());
  if (undoStack.length > 80) undoStack.shift();
  redoStack = [];
  dirty = true;
}
function undo() {
  if (!undoStack.length) return;
  redoStack.push(snapshot());
  restore(undoStack.pop());
  dirty = true; dirtyMeshes = true; renderSide();
}
function redo() {
  if (!redoStack.length) return;
  undoStack.push(snapshot());
  restore(redoStack.pop());
  dirty = true; dirtyMeshes = true; renderSide();
}

/* --------------------------------- 3D 渲染 --------------------------------- */

function worldCenter(part, x, y, z) {
  const [ox, oz] = partOffsetXZ(part);
  return [x + ox + 0.5, y + 0.5, z + oz + 0.5];
}

function rebuildMeshes() {
  for (const { mesh } of partMeshes) { scene3d.remove(mesh); mesh.dispose(); }
  partMeshes = [];
  meshList = [];
  if (!model) { boundsBox.visible = false; return; }
  for (let pi = 0; pi < model.parts.length; pi++) {
    const part = model.parts[pi];
    if (!part.voxels.size) continue;
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    const mesh = new THREE.InstancedMesh(geo, mat, part.voxels.size);
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    mesh.userData.cells = new Array(part.voxels.size);
    let i = 0;
    for (const [key, cid] of part.voxels) {
      const [x, y, z] = key.split(',').map(Number);
      const [wx, wy, wz] = worldCenter(part, x, y, z);
      dummy.position.set(wx, wy, wz);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      const rgb = colorOf(cid);
      col.setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.SRGBColorSpace);
      mesh.setColorAt(i, col);
      mesh.userData.cells[i] = { part: pi, x, y, z };
      i++;
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.frustumCulled = false;
    scene3d.add(mesh);
    partMeshes.push({ mesh, partIndex: pi });
    meshList.push(mesh);
  }
  // 当前部件边界框
  const part = getPart();
  if (part) {
    const [ox, oz] = partOffsetXZ(part);
    boundsBox.visible = true;
    boundsBox.scale.set(part.size[0], part.size[1], part.size[2]);
    boundsBox.position.set(ox + part.size[0] / 2, part.size[1] / 2, oz + part.size[2] / 2);
  } else boundsBox.visible = false;
  updateStats();
}

function updateStats() {
  if (!statEl || !model) return;
  let n = 0;
  for (const p of model.parts) n += p.voxels.size;
  statEl.textContent = `${n.toLocaleString()} 体素`;
}

function resetCamera() {
  const part = getPart();
  const s = part ? Math.max(...part.size) : 8;
  controls.target.set(0, (part?.size[1] || 8) / 2, 0);
  camera.position.set(s * 1.25, s * 1.15 + 2, s * 1.55);
  controls.update();
}

/* --------------------------------- 拾取 & 交互 ------------------------------ */

function pickAt(clientX, clientY) {
  const rect = canvasEl.getBoundingClientRect();
  pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  const hits = raycaster.intersectObjects(meshList, false);
  if (hits.length) {
    const hit = hits[0];
    const cell = hit.object.userData.cells[hit.instanceId];
    const part = model.parts[cell.part];
    const [wx, wy, wz] = worldCenter(part, cell.x, cell.y, cell.z);
    const dx = hit.point.x - wx, dy = hit.point.y - wy, dz = hit.point.z - wz;
    const ax = Math.abs(dx), ay = Math.abs(dy), az = Math.abs(dz);
    const n = [0, 0, 0];
    if (ax >= ay && ax >= az) n[0] = Math.sign(dx) || 1;
    else if (ay >= az) n[1] = Math.sign(dy) || 1;
    else n[2] = Math.sign(dz) || 1;
    return { cell, normal: n, part };
  }
  const gh = raycaster.intersectObject(groundPlane, false);
  if (gh.length && model.parts.length) {
    const part = model.parts[activePart] || model.parts[0];
    const [ox, oz] = partOffsetXZ(part);
    const p = gh[0].point;
    return { cell: null, normal: [0, 1, 0], part, ground: [Math.floor(p.x - ox), 0, Math.floor(p.z - oz)] };
  }
  return null;
}

function computeHover(p) {
  if (!p) return null;
  if (p.cell) {
    const part = model.parts[p.cell.part];
    const target = [p.cell.x + p.normal[0], p.cell.y + p.normal[1], p.cell.z + p.normal[2]];
    return { part, cell: p.cell, normal: p.normal, target, validTarget: inBounds(part, target) };
  }
  return { part: p.part, cell: null, normal: p.normal, target: p.ground, validTarget: inBounds(p.part, p.ground) };
}

function inBounds(part, [x, y, z]) {
  return x >= 0 && y >= 0 && z >= 0 && x < part.size[0] && y < part.size[1] && z < part.size[2];
}

function updateHover(clientX, clientY) {
  if (!model) return;
  let p = null;
  if (clientX !== undefined) p = computeHover(pickAt(clientX, clientY));
  hoverState = p;
  if (!p) {
    ghost.visible = ghostEdges.visible = hoverOutline.visible = false;
    if (posEl) posEl.textContent = '—';
    return;
  }
  const part = p.part;
  if (p.cell) {
    const [wx, wy, wz] = worldCenter(part, p.cell.x, p.cell.y, p.cell.z);
    hoverOutline.visible = true;
    hoverOutline.position.set(wx, wy, wz);
    posEl.textContent = `${part.id}  x ${p.cell.x} y ${p.cell.y} z ${p.cell.z}`;
  } else hoverOutline.visible = false;

  let gpos = null;
  if (tool === 'place') { if (p.validTarget) gpos = p.target; }
  else if (tool === 'paint' || tool === 'erase' || tool === 'pick') gpos = p.cell ? [p.cell.x, p.cell.y, p.cell.z] : null;
  if (gpos) {
    const [wx, wy, wz] = worldCenter(part, gpos[0], gpos[1], gpos[2]);
    ghost.visible = ghostEdges.visible = true;
    ghost.position.set(wx, wy, wz);
    ghostEdges.position.set(wx, wy, wz);
    const rgb = colorOf(colorId);
    ghost.material.color.setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.SRGBColorSpace);
    ghost.material.opacity = tool === 'place' ? 0.55 : 0.18;
    ghostEdges.material.color.set(tool === 'erase' ? 0xff7a85 : 0x9cc7ff);
  } else { ghost.visible = ghostEdges.visible = false; }
  if (!p.validTarget && tool === 'place' && p.cell) { /* 超出边界：不显示幽灵 */ }
}

function handleClick(clientX, clientY, button) {
  if (!model) return;
  const p = computeHover(pickAt(clientX, clientY));
  if (!p) return;
  const part = p.part;
  const pi = model.parts.indexOf(part);
  if (button === 2) {
    if (p.cell) {
      pushUndo();
      part.voxels.delete(K(p.cell.x, p.cell.y, p.cell.z));
      dirtyMeshes = true; renderSide();
    }
    return;
  }
  if (button !== 0) return;
  if (tool === 'place') {
    if (!p.validTarget) { toast('超出部件尺寸（可在右侧修改部件尺寸）', 'err'); return; }
    pushUndo();
    activePart = pi;
    part.voxels.set(K(...p.target), colorId);
    dirtyMeshes = true; renderSide();
  } else if (tool === 'erase') {
    if (p.cell) {
      pushUndo();
      part.voxels.delete(K(p.cell.x, p.cell.y, p.cell.z));
      dirtyMeshes = true; renderSide();
    }
  } else if (tool === 'paint') {
    if (p.cell) {
      pushUndo();
      part.voxels.set(K(p.cell.x, p.cell.y, p.cell.z), colorId);
      dirtyMeshes = true; renderSide();
    }
  } else if (tool === 'pick') {
    if (p.cell) {
      const cid = part.voxels.get(K(p.cell.x, p.cell.y, p.cell.z));
      if (cid) { colorId = cid; renderSide(); }
    }
  }
}

function bindEvents() {
  canvasEl.addEventListener('pointerdown', (e) => { downInfo = { x: e.clientX, y: e.clientY, button: e.button }; });
  canvasEl.addEventListener('pointerup', (e) => {
    if (!downInfo) return;
    const moved = Math.hypot(e.clientX - downInfo.x, e.clientY - downInfo.y);
    const btn = downInfo.button;
    downInfo = null;
    if (moved > 6) { updateHover(e.clientX, e.clientY); return; }
    handleClick(e.clientX, e.clientY, btn);
    updateHover(e.clientX, e.clientY);
  });
  canvasEl.addEventListener('pointermove', (e) => updateHover(e.clientX, e.clientY));
  canvasEl.addEventListener('pointerleave', () => { hoverState = null; ghost.visible = ghostEdges.visible = hoverOutline.visible = false; });
  canvasEl.addEventListener('contextmenu', (e) => e.preventDefault());

  window.addEventListener('keydown', (e) => {
    if (!visible || !model) return;
    const tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); saveModel(); return; }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === '1') setTool('place');
    else if (k === '2') setTool('erase');
    else if (k === '3') setTool('paint');
    else if (k === '4') setTool('pick');
  });
}

function setTool(t) {
  tool = t;
  if (helpEl) {
    const tips = {
      place: '<b>放置</b> · 左键点击方块表面（或地面）→ 放置当前颜色的体素；右键删除',
      erase: '<b>擦除</b> · 左键点击体素 → 删除',
      paint: '<b>涂色</b> · 左键点击体素 → 改成当前颜色',
      pick: '<b>吸取</b> · 左键点击体素 → 取它的颜色',
    };
    helpEl.innerHTML = tips[t] + '<br/>拖拽旋转视角 · 滚轮缩放 · 右键拖拽平移';
  }
  if (model) renderSide();
}

/* --------------------------------- 模型列表 -------------------------------- */

function renderList() {
  clear(listEl);
  if (!models.length) { listEl.append(h('div', { class: 'empty-tip' }, '还没有 Vox 模型')); return; }
  for (const m of models) {
    listEl.append(h('div', {
      class: 'vox-item' + (model?.name === m.name && model?.__file === m.name ? ' active' : ''), dataset: { name: m.name },
      onclick: () => openModel(m),
    },
      h('div', { class: 't' }, m.label || m.name),
      h('div', { class: 's' }, m.name,
        m.hasSource ? h('span', { class: 'badge ok' }, '可编辑') : h('span', { class: 'badge warn' }, '仅成品'),
        h('span', { style: { marginLeft: 'auto' } }, m.category || 'prop')),
    ));
  }
}

function activeName() { return model?.name || null; }

async function openModel(m) {
  if (!m.hasSource) {
    const ok = await confirmModal('仅成品模型', `「${m.label || m.name}」没有 .model.json 源码（可能来自外部 .voxaproject），只能查看信息和预览。\n可以点「生成预览」查看渲染图。\n\n要删除它吗？`, '保留');
    return;
  }
  try {
    const res = await api(`/api/projects/${projectId}/voxa/${m.name}/source`);
    const src = res.model;
    model = modelFromSource(m.name, src);
    model.__file = m.name;
    activePart = 0;
    undoStack = []; redoStack = [];
    dirty = false;
    colorId = model.palette[0]?.id ?? 1;
    previewTs = Date.now();
    showEditor(true);
    resetCamera();
    setTool(tool);
    renderSide();
    renderList();
    dirtyMeshes = true;
  } catch (e) { toast('读取模型源码失败：' + e.message, 'err'); }
}

function modelFromSource(name, src) {
  const palette = [];
  const parts = [];
  for (const op of src.operations || []) {
    if (op.op === 'palette.set') for (const c of op.colors || []) palette.push({ id: c.id, rgb: [...c.rgb] });
    else if (op.op === 'node.create' && op.kind === 'part') {
      const size = op.size || [8, 8, 8];
      parts.push({ id: op.id, label: op.name || op.id, size: [...size], voxels: new Map() });
    } else if (op.op === 'voxel.fill' && op.color) {
      const part = parts.find((p) => p.id === op.node);
      if (!part) continue;
      const [x0, y0, z0] = op.min, [x1, y1, z1] = op.max;
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) part.voxels.set(K(x, y, z), op.color);
    } else if (op.op === 'voxel.erase') {
      const part = parts.find((p) => p.id === op.node);
      if (!part) continue;
      const [x0, y0, z0] = op.min, [x1, y1, z1] = op.max;
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) part.voxels.delete(K(x, y, z));
    }
  }
  if (!palette.length) palette.push(...DEFAULT_PALETTE.map((c) => ({ ...c })));
  if (!parts.length) parts.push({ id: 'body', label: 'body', size: [8, 8, 8], voxels: new Map() });
  return { name, label: src.label || name, category: src.category || 'prop', palette, parts };
}

function showEditor(show) {
  renderEmptyState();
  if (show) requestAnimationFrame(() => resize());
}

/* --------------------------------- 新建/导入 -------------------------------- */

async function newModelDialog() {
  const nameIn = h('input', { class: 'input', placeholder: '小写字母开头，仅 a-z 0-9 _，最多 24 位', value: '', autocomplete: 'off' });
  const labelIn = h('input', { class: 'input', placeholder: '例如：小房子', value: '', autocomplete: 'off' });
  const catSel = h('select', { class: 'input' }, ...CATEGORIES.map(([v, t]) => h('option', { value: v }, t)));
  const errEl = h('div', { class: 'err-line' }, '');
  let okBtn = null;
  const doCreate = (close) => {
    const name = nameIn.value.trim();
    const label = labelIn.value.trim() || name;
    if (!/^[a-z][a-z0-9_]{0,23}$/.test(name)) { errEl.textContent = '模型名不合法：需小写字母开头，a-z 0-9 _，最多 24 位'; return; }
    if (model && model.name === name) { errEl.textContent = '已存在同名模型，请换一个名字'; return; }
    close(true);
    model = {
      name, label, category: catSel.value, __file: name,
      palette: DEFAULT_PALETTE.map((c) => ({ id: c.id, rgb: [...c.rgb] })),
      parts: [{ id: 'body', label: 'body', size: [8, 8, 8], voxels: new Map() }],
    };
    activePart = 0; colorId = 1; undoStack = []; redoStack = []; dirty = false; previewTs = 0;
    showEditor(true);
    resetCamera();
    setTool('place');
    renderSide();
    renderList();
    dirtyMeshes = true;
    toast('已新建模型 ' + name + '，画完记得点「保存并构建」', 'ok');
  };
  customModal({
    title: '新建 Vox 模型',
    subtitle: '在 voxa 体素网格里建模，保存时写入 .model.json 并调用 boxplay voxa build',
    width: 440,
    body: [
      h('div', { class: 'field' }, h('label', null, '模型名（文件名 & 代码里使用的名字）'), nameIn),
      h('div', { class: 'field' }, h('label', null, '显示名称'), labelIn),
      h('div', { class: 'field' }, h('label', null, '类别'), catSel),
      errEl,
    ],
    onMount: (box, close) => {
      nameIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') doCreate(close); });
      setTimeout(() => nameIn.focus(), 30);
    },
    actions: (close) => [
      h('button', { class: 'btn ghost', onclick: () => close(null) }, '取消'),
      (okBtn = h('button', { class: 'btn accent', onclick: () => doCreate(close) }, '创建')),
    ],
  });
}

/* --------------------------------- .vox 导入 -------------------------------- */

function parseVox(buffer) {
  const bytes = new Uint8Array(buffer);
  const dv = new DataView(buffer);
  const tag = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (tag !== 'VOX ') throw new Error('不是 MagicaVoxel .vox 文件');
  let size = null; const voxels = []; let vpal = null;
  const walk = (start, end) => {
    let p = start;
    while (p + 12 <= end) {
      const id = String.fromCharCode(bytes[p], bytes[p + 1], bytes[p + 2], bytes[p + 3]);
      const contentSize = dv.getUint32(p + 4, true), childSize = dv.getUint32(p + 8, true);
      const c0 = p + 12, c1 = c0 + contentSize, e = c1 + childSize;
      if (id === 'SIZE') size = [dv.getInt32(c0, true), dv.getInt32(c0 + 4, true), dv.getInt32(c0 + 8, true)];
      else if (id === 'XYZI') {
        const n = dv.getInt32(c0, true);
        for (let i = 0; i < n; i++) { const o = c0 + 4 + i * 4; voxels.push([bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]]); }
      } else if (id === 'RGBA') {
        vpal = [];
        for (let i = 0; i < 256; i++) { const o = c0 + i * 4; vpal.push([bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]]); }
      }
      if (childSize > 0) walk(c1, e);
      p = e;
    }
  };
  walk(8, bytes.length);
  if (!size || !voxels.length) throw new Error('.vox 文件里没有模型数据');
  return { size, voxels, palette: vpal };
}

function voxToModel(fileName, parsed) {
  const [sx, sy, sz] = parsed.size; // vox: x 右, y 深, z 上
  // voxa: X 右, Y 上, Z 前 → (x, z, y)
  const size = [Math.min(256, sx), Math.min(256, sz), Math.min(256, sy)];
  const palette = []; const colorMap = new Map();
  const voxels = new Map();
  for (const [x, y, z, ci] of parsed.voxels) {
    let rgb = [255, 0, 255];
    if (parsed.palette) {
      const c = parsed.palette[(ci - 1 + 256) % 256];
      if (c && c[3] > 0) rgb = [c[0], c[1], c[2]];
    } else {
      // MagicaVoxel 默认色板（近似）：按索引生成可见色
      rgb = [((ci * 67) % 200) + 40, ((ci * 131) % 200) + 40, ((ci * 29) % 200) + 40];
    }
    const ck = rgb.join(',');
    let id = colorMap.get(ck);
    if (!id) { id = palette.length + 1; if (id > 255) id = 255; palette.push({ id, rgb }); colorMap.set(ck, id); }
    const vx = Math.min(x, size[0] - 1), vy = Math.min(z, size[1] - 1), vz = Math.min(y, size[2] - 1);
    voxels.set(K(vx, vy, vz), id);
  }
  const base = fileName.replace(/\.vox$/i, '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^[^a-z]+/, '').slice(0, 20) || 'vox';
  const name = (base + '_' + Date.now().toString(36).slice(-3));
  return {
    name, label: fileName.replace(/\.vox$/i, ''), category: 'prop', __file: name,
    palette: palette.length ? palette : DEFAULT_PALETTE.map((c) => ({ ...c })),
    parts: [{ id: 'body', label: 'body', size, voxels }],
  };
}

async function importVox() {
  try {
    const picked = await api('/api/dialog/pick-vox', { method: 'POST', body: { prompt: '选择 MagicaVoxel .vox 文件' } });
    if (!picked.base64) return;
    const bin = atob(picked.base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const parsed = parseVox(bytes.buffer);
    model = voxToModel(picked.fileName || 'model.vox', parsed);
    activePart = 0; colorId = model.palette[0]?.id ?? 1;
    undoStack = []; redoStack = []; dirty = true; previewTs = 0;
    showEditor(true);
    resetCamera();
    setTool('place');
    renderSide();
    renderList();
    dirtyMeshes = true;
    toast(`已导入 ${picked.fileName}（${parsed.voxels.length} 体素），正在保存…`, 'ok');
    await saveModel();
  } catch (e) { toast('导入 .vox 失败：' + e.message, 'err'); }
}

/* --------------------------------- 保存 & 构建 ------------------------------- */

function toOperations(m) {
  const ops = [];
  ops.push({ op: 'palette.set', colors: m.palette.map((c) => ({ id: c.id, rgb: c.rgb })) });
  for (const p of m.parts) ops.push({ op: 'node.create', id: p.id, kind: 'part', name: p.label || p.id, size: p.size });
  for (const p of m.parts) {
    const groups = new Map(); // color,y,z → [x...]
    for (const [key, c] of p.voxels) {
      const [x, y, z] = key.split(',').map(Number);
      const gk = c + ',' + y + ',' + z;
      let arr = groups.get(gk); if (!arr) { arr = []; groups.set(gk, arr); }
      arr.push(x);
    }
    for (const [gk, xs] of groups) {
      const [c, y, z] = gk.split(',').map(Number);
      xs.sort((a, b) => a - b);
      let s = xs[0], prev = xs[0];
      for (let i = 1; i <= xs.length; i++) {
        const cur = xs[i];
        if (cur === prev + 1) { prev = cur; continue; }
        ops.push({ op: 'voxel.fill', node: p.id, min: [s, y, z], max: [prev, y, z], color: c });
        if (cur !== undefined) { s = cur; prev = cur; }
      }
    }
  }
  return ops;
}

async function saveModel() {
  if (!model) return false;
  try {
    const operations = toOperations(model);
    if (operations.length > 4096) toast('操作数较多（' + operations.length + '），voxa 上限 4096，可能会失败', 'err');
    const res = await api(`/api/projects/${projectId}/voxa/${model.name}`, {
      method: 'POST',
      body: { model: { label: model.label, category: model.category, operations } },
    });
    dirty = false;
    app?.appendLog?.(['✓ voxa build ' + model.name + ' 成功', ...(res.log || '').split('\n').filter(Boolean)]);
    await voxaView.refresh();
    previewTs = Date.now();
    renderSide();
    toast(`已保存并构建 voxa/${model.name}.voxaproject`, 'ok');
    return true;
  } catch (e) {
    app?.appendLog?.(['✗ voxa build 失败：' + e.message]);
    toast('voxa build 失败：' + String(e.message).slice(0, 200), 'err');
    app?.openLog?.();
    return false;
  }
}

async function runVoxaApi(kind) {
  if (!model) return;
  if (dirty) { const ok = await saveModel(); if (!ok) return; }
  try {
    const res = await api(`/api/projects/${projectId}/voxa/${model.name}/${kind}`, { method: 'POST', body: {} });
    if (kind === 'preview') {
      await voxaView.refresh();
      previewTs = Date.now();
      renderSide();
      toast('预览图已更新', 'ok');
    } else {
      toast(`已导出 ${res.glb}`, 'ok');
    }
    app?.appendLog?.(res.log ? res.log.split('\n').filter(Boolean) : ['✓ ' + kind]);
  } catch (e) {
    toast((kind === 'preview' ? '生成预览' : '导出 GLB') + '失败：' + String(e.message).slice(0, 200), 'err');
    app?.appendLog?.(['✗ ' + e.message]);
    app?.openLog?.();
  }
}

async function deleteModel() {
  if (!model) return;
  const ok = await confirmModal('删除模型', `确定删除模型「${model.name}」吗？会同时删除 .voxaproject、.model.json 和预览图。`, '删除');
  if (!ok) return;
  try {
    const res = await api(`/api/projects/${projectId}/voxa/${model.name}`, { method: 'DELETE' });
    models = res.models || [];
    model = null;
    renderList(); renderEmptyState();
    toast('模型已删除', 'ok');
  } catch (e) { toast('删除失败：' + e.message, 'err'); }
}

/* --------------------------------- 右侧面板 -------------------------------- */

function renderSide() {
  if (!model) return;
  ensureColorId();
  clear(sideEl);
  const part = getPart();
  const TOOLS = { place: ['cursor', '放置', '1'], erase: ['eraser', '擦除', '2'], paint: ['brush', '涂色', '3'], pick: ['pipette', '吸取', '4'] };

  // 操作区
  const toolBtn = (t) => {
    const [ic, label, key] = TOOLS[t];
    return h('button', { class: 'tool-btn' + (tool === t ? ' active' : ''), onclick: () => setTool(t) }, icon(ic, 13), h('span', null, label), h('kbd', null, key));
  };
  sideEl.append(h('div', { class: 'side-section' },
    h('div', { class: 'title' }, '工具'),
    h('div', { class: 'vox-tools' }, ...Object.keys(TOOLS).map(toolBtn)),
    h('div', { class: 'vox-acts' },
      h('button', { class: 'icon-btn', onclick: () => undo(), title: '撤销 (⌘Z)' }, icon('undo', 13)),
      h('button', { class: 'icon-btn', onclick: () => redo(), title: '重做 (⇧⌘Z)' }, icon('redo', 13)),
      h('button', { class: 'tool-btn', onclick: () => { resetCamera(); }, title: '重置相机' }, icon('target', 13), h('span', null, '重置视角')),
      h('div', { class: 'spacer' }),
      h('button', { class: 'btn sm accent', onclick: () => saveModel(), title: '写入 .model.json 并调用 boxplay voxa build' }, '保存并构建'),
    ),
    h('div', { class: 'vox-acts vox-grid' },
      h('button', { class: 'btn sm ghost', onclick: () => runVoxaApi('preview') }, icon('image', 12), h('span', null, '生成预览')),
      h('button', { class: 'btn sm ghost', onclick: () => runVoxaApi('export') }, icon('download', 12), h('span', null, '导出 GLB')),
      h('button', { class: 'btn sm ghost', onclick: () => app?.runAction?.('voxa-upload', { name: model.name }) }, icon('upload', 12), h('span', null, '上传模型')),
      h('button', { class: 'btn sm ghost vox-del', onclick: () => deleteModel() }, icon('trash', 12), h('span', null, '删除模型')),
    ),
    dirty ? h('div', { class: 'dirty-note' }, '有未保存的修改 · ⌘S 保存并构建') : null,
  ));

  // 模型信息
  const labelIn = h('input', { class: 'input', value: model.label, onchange: (e) => { model.label = e.target.value.trim() || model.name; dirty = true; } });
  const catSel = h('select', { class: 'input', onchange: (e) => { model.category = e.target.value; dirty = true; } },
    ...CATEGORIES.map(([v, t]) => h('option', { value: v, selected: v === model.category }, t)));
  sideEl.append(h('div', { class: 'side-section' },
    h('div', { class: 'title' }, '模型信息'),
    h('div', { class: 'side-row' }, h('label', null, '名称'), h('span', { class: 'mono-val' }, model.name)),
    h('div', { class: 'side-row' }, h('label', null, '显示名'), labelIn),
    h('div', { class: 'side-row' }, h('label', null, '类别'), catSel),
  ));

  // 调色板
  const swatches = h('div', { class: 'swatch-grid' });
  for (const c of model.palette) {
    const css = `rgb(${c.rgb[0]},${c.rgb[1]},${c.rgb[2]})`;
    swatches.append(h('button', {
      class: 'swatch' + (c.id === colorId ? ' active' : ''), style: { background: css }, title: `#${c.id}  rgb(${c.rgb.join(', ')})`,
      onclick: () => { colorId = c.id; renderSide(); if (hoverState) updateHover(); },
    }));
  }
  const colorPick = h('input', { type: 'color', value: rgbToHex(colorOf(colorId)), style: { width: '30px', height: '26px', padding: '0', border: '1px solid var(--line-2)', borderRadius: '4px', background: 'none', cursor: 'pointer' } });
  colorPick.addEventListener('input', () => {
    const rgb = hexToRgb(colorPick.value);
    const c = model.palette.find((p) => p.id === colorId);
    if (c) { c.rgb = rgb; dirty = true; renderSide(); dirtyMeshes = true; }
  });
  sideEl.append(h('div', { class: 'side-section' },
    h('div', { class: 'title' }, '调色板'),
    swatches,
    h('div', { class: 'vox-acts', style: { marginTop: '8px' } },
      colorPick,
      h('button', { class: 'btn sm', onclick: () => addColor() }, icon('plus', 11), h('span', null, '添加颜色')),
      h('div', { class: 'spacer' }),
      h('button', { class: 'icon-btn danger', onclick: () => removeColor(), title: '删除选中颜色' }, icon('trash', 12)),
    ),
  ));

  // 部件
  const partList = h('div');
  model.parts.forEach((p, i) => {
    partList.append(h('div', { class: 'part-item' + (i === activePart ? ' active' : ''), onclick: () => { activePart = i; dirtyMeshes = true; renderSide(); } },
      h('span', null, p.label || p.id, ' ', h('small', null, `${p.size.join('×')} · ${p.voxels.size}`)),
    ));
  });
  const sizeInput = (axis) => h('input', {
    class: 'input', type: 'number', min: 1, max: 64, value: part ? part.size[axis] : 8, style: { width: '50px', padding: '3px 5px' },
    onchange: (e) => {
      if (!part) return;
      const v = Math.max(1, Math.min(64, Number(e.target.value) || 1));
      part.size[axis] = v;
      for (const key of [...part.voxels.keys()]) {
        const [x, y, z] = key.split(',').map(Number);
        if (x >= part.size[0] || y >= part.size[1] || z >= part.size[2]) part.voxels.delete(key);
      }
      dirty = true; dirtyMeshes = true; renderSide();
    },
  });
  sideEl.append(h('div', { class: 'side-section' },
    h('div', { class: 'title' }, '部件'),
    partList,
    h('button', { class: 'btn sm ghost', style: { width: '100%', marginBottom: '8px' }, onclick: () => addPart() }, icon('plus', 11), h('span', null, '添加部件')),
    part ? h('div', null,
      h('div', { class: 'side-row' }, h('label', null, 'ID'), h('span', { class: 'mono-val' }, part.id)),
      h('div', { class: 'side-row' }, h('label', null, '尺寸'), sizeInput(0), '×', sizeInput(1), '×', sizeInput(2)),
      h('div', { class: 'side-row' }, h('label', null, '名称'), h('input', { class: 'input', value: part.label || part.id, onchange: (e) => { part.label = e.target.value.trim() || part.id; dirty = true; } })),
      model.parts.length > 1 ? h('button', { class: 'btn sm danger', style: { width: '100%' }, onclick: () => removePart() }, '删除当前部件') : null,
    ) : null,
  ));

  // 预览
  const previewBox = h('div', { class: 'vox-preview-box' });
  const entry = models.find((x) => x.name === model.name);
  if (entry?.previewFile && previewTs) {
    previewBox.append(h('img', { src: `/api/projects/${projectId}/raw?path=${encodeURIComponent('voxa/' + model.name + '-preview.png')}&t=${previewTs}`, alt: 'preview' }));
  } else {
    previewBox.append(h('div', { class: 'empty' }, '生成预览后在此显示渲染图'));
  }
  sideEl.append(h('div', { class: 'side-section' }, h('div', { class: 'title' }, '渲染预览'), previewBox));
}

function rgbToHex(rgb) { return '#' + rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join(''); }
function hexToRgb(hex) { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }

function addColor() {
  if (!model) return;
  if (model.palette.length >= 250) { toast('调色板最多 255 色', 'err'); return; }
  let id = 1;
  const ids = new Set(model.palette.map((c) => c.id));
  while (ids.has(id)) id++;
  const base = colorOf(colorId);
  const rgb = base.map((v) => Math.max(0, Math.min(255, v + 24)));
  model.palette.push({ id, rgb });
  colorId = id; dirty = true; renderSide();
}
function removeColor() {
  if (!model || model.palette.length <= 1) { toast('至少保留 1 种颜色', 'err'); return; }
  const idx = model.palette.findIndex((c) => c.id === colorId);
  if (idx < 0) return;
  const target = model.palette[idx];
  let used = 0;
  for (const p of model.parts) for (const c of p.voxels.values()) if (c === target.id) used++;
  if (used) { toast(`该颜色还有 ${used} 个体素在使用，请先改色或擦除`, 'err'); return; }
  model.palette.splice(idx, 1);
  colorId = model.palette[0].id;
  dirty = true; renderSide();
}

async function addPart() {
  if (!model) return;
  const id = newPartId();
  model.parts.push({ id, label: id, size: [8, 8, 8], voxels: new Map() });
  activePart = model.parts.length - 1;
  dirty = true; dirtyMeshes = true;
  renderSide();
  toast(`已添加部件 ${id}（默认 8×8×8）`, 'ok');
}
function removePart() {
  if (!model || model.parts.length <= 1) return;
  model.parts.splice(activePart, 1);
  activePart = Math.max(0, activePart - 1);
  dirty = true; dirtyMeshes = true;
  renderSide();
}