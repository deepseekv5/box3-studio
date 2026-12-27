// 官方方块库：383 种方块 + block-atlas 图集（tileSize 16 / cellSize 18 / pad 1 / 32 列）
let DATA = null;
const tileCanvasCache = new Map();
const thumbCache = new Map();

export const CATEGORY_LABELS = {
  all: '全部', nature: '自然', structure: '建筑', color: '颜色', light: '灯光',
  element: '装饰', letter: '字母', number: '数字', symbol: '符号', food: '食物', other: '其他',
};

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图片加载失败: ' + src));
    img.src = src;
  });
}

export async function loadBlocks() {
  if (DATA) return DATA;
  const [data, atlas] = await Promise.all([
    fetch('/data/block-atlas.json').then((r) => r.json()),
    loadImage('/data/block-atlas.png'),
  ]);
  const blocks = {};
  for (const b of data.blocks || []) {
    const faces = Array.isArray(b.faces) ? b.faces : [0, 0, 0, 0, 0, 0];
    // faceOrder: [left, right, bottom, top, front, back]
    blocks[b.name] = { ...b, faceTiles: faces, thumbTiles: [faces[3] ?? 0, faces[4] ?? faces[1] ?? 0, faces[0] ?? 0] };
  }
  DATA = {
    blocks,
    byId: data.idByNum || {},
    tiles: data.tiles || [],
    faceOrder: data.faceOrder || ['left', 'right', 'bottom', 'top', 'front', 'back'],
    threeSlotToFace: data.threeSlotToFace || [1, 0, 3, 2, 4, 5],
    categories: data.categories || [],
    tileSize: data.tileSize || 16,
    cellSize: data.cellSize || 18,
    pad: data.pad ?? 1,
    columns: data.cellsPerRow || 32,
    atlasW: atlas.naturalWidth || atlas.width || 576,
    atlasH: atlas.naturalHeight || atlas.height || 576,
    atlas,
  };
  return DATA;
}

export function getBlockData() { return DATA; }

/** 某一块 16×16 贴图（来自 block-atlas 图集） */
export function getTileCanvas(tileIndex) {
  let c = tileCanvasCache.get(tileIndex);
  if (c) return c;
  const { columns, atlas, tileSize, cellSize, pad } = DATA;
  const col = tileIndex % columns;
  const row = Math.floor(tileIndex / columns);
  c = document.createElement('canvas');
  c.width = tileSize; c.height = tileSize;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(atlas, col * cellSize + pad, row * cellSize + pad, tileSize, tileSize, 0, 0, tileSize, tileSize);
  tileCanvasCache.set(tileIndex, c);
  return c;
}

function drawFace(ctx, tile, o, u, v, S) {
  ctx.save();
  ctx.setTransform(u[0] * S, u[1] * S, v[0] * S, v[1] * S, o[0] * S, o[1] * S);
  ctx.drawImage(tile, 0, 0, 16, 16, 0, 0, 1, 1);
  ctx.restore();
}
function fillPoly(ctx, pts, color, S) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = color;
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x * S, y * S) : ctx.moveTo(x * S, y * S)));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/** 等距方块缩略图（三面：顶 / 右前 / 左前） */
export function drawBlockThumb(canvas, name) {
  const B = DATA?.blocks?.[name];
  if (!B) return;
  const S = canvas.width || 44;
  if (canvas.width !== S || canvas.height !== S) { canvas.width = S; canvas.height = S; }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, S, S);
  const transparent = (B.transparent || B.fluid) && !B.fluid;
  ctx.globalAlpha = transparent ? 0.82 : 1;
  const [tTop, tR, tL] = [B.thumbTiles[0] ?? 0, B.thumbTiles[1] ?? 0, B.thumbTiles[2] ?? 0];
  drawFace(ctx, getTileCanvas(tTop), [0.04, 0.27], [0.46, -0.23], [0.46, 0.23], S);
  drawFace(ctx, getTileCanvas(tL), [0.04, 0.27], [0.46, 0.23], [0, 0.47], S);
  drawFace(ctx, getTileCanvas(tR), [0.5, 0.50], [0.46, -0.23], [0, 0.47], S);
  ctx.globalAlpha = 1;
  fillPoly(ctx, [[0.04, 0.27], [0.5, 0.50], [0.5, 0.97], [0.04, 0.74]], 'rgba(0,0,0,0.13)', S);
  fillPoly(ctx, [[0.5, 0.50], [0.96, 0.27], [0.96, 0.74], [0.5, 0.97]], 'rgba(0,0,0,0.28)', S);
}

/** 生成并缓存缩略图 dataURL（给 <img> 或列表用） */
export function blockThumbURL(name, size = 48) {
  const key = name + '@' + size;
  if (thumbCache.has(key)) return thumbCache.get(key);
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  drawBlockThumb(c, name);
  const url = c.toDataURL();
  thumbCache.set(key, url);
  return url;
}

export function blockZh(name) {
  const B = DATA?.blocks?.[name];
  return (B && (B.zh || name)) || name;
}

export function blockCategories() {
  const counts = { all: 0 };
  for (const [name, b] of Object.entries(DATA.blocks)) {
    if (name === 'air') continue;
    counts.all++;
    const c = b.category || 'other';
    counts[c] = (counts[c] || 0) + 1;
  }
  return counts;
}

export function sortedBlockNames() {
  return Object.keys(DATA.blocks).filter((n) => n !== 'air');
}