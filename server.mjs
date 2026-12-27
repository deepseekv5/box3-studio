// Box3 Studio 本地服务：项目管理、文件读写、场景/模型保存、BoxPlay 命令执行
// 运行：node server.mjs   （默认 http://127.0.0.1:43610）
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { spawn, execFile, spawnSync } from 'node:child_process';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const TEMPLATE_DIR = path.join(ROOT, 'templates');
const TEMPLATE = path.join(TEMPLATE_DIR, 'box3-starter');
const HOME = os.homedir();
const PORT = Number(process.env.BOX3_STUDIO_PORT || 43610);
const CONFIG_DIR = path.join(HOME, '.box3-studio');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');
const PUBLISH_DIR = path.join(CONFIG_DIR, 'publishes');
const PUBLISH_FILE = path.join(CONFIG_DIR, 'publishes.json');
const APP_VERSION = '1.11.0';
const REPO_URL = 'https://github.com/deepseekv5/box3-studio';
const SITE_URL = 'https://deepseekv5.github.io/box3-studio/';
const DEFAULT_WORKSPACE = process.env.BOX3_STUDIO_WORKSPACE || path.join(HOME, 'Documents', 'Box3Projects');
const IS_WIN = process.platform === 'win32';
const BUNDLED_BOXPLAY = path.join(ROOT, 'vendor', 'boxplay', 'boxplay.cjs');

// 内置 JS（server / BoxPlay CLI / npm）一律用当前进程的二进制：客户端里是 Electron，配 childEnv() 的
// ELECTRON_RUN_AS_NODE=1 就是内置 Node —— Windows / macOS 都不要求用户装 Node.js 或 npm
const NODE_BIN = process.execPath;
const BUNDLED_NPM_CLI = path.join(ROOT, 'vendor', 'npm', 'bin', 'npm-cli.js');
const SYS_NPM_BIN = IS_WIN ? 'npm.cmd' : (fs.existsSync('/opt/homebrew/bin/npm') ? '/opt/homebrew/bin/npm' : 'npm');

const SKIP_DIRS = new Set(['node_modules', 'dist', 'dist-ssr', '.git', '.tmp', '.vite', '.cache', '__pycache__', '.DS_Store']);
const TEXT_EXT = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.json', '.css', '.html', '.md', '.txt', '.svg', '.yml', '.yaml', '.toml', '.gitignore', '.tmpl', '.xml', '.glsl', '.vert', '.frag']);

/* ---------------------------------- 工具 ---------------------------------- */

function hashId(p) {
  return crypto.createHash('sha1').update(path.resolve(p)).digest('hex').slice(0, 10);
}
function ok(res, data) {
  res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(data ?? { ok: true }));
}
function fail(res, status, message) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify({ ok: false, error: String(message || 'error') }));
}
/** 大 JSON 响应：>48KB 且客户端支持 gzip 时压缩输出（config / kernel-world / 项目数据） */
function okGz(req, res, data) {
  const body = JSON.stringify(data ?? { ok: true });
  const ae = String((req && req.headers && req.headers['accept-encoding']) || '');
  if (body.length > 48 * 1024 && /\bgzip\b/.test(ae)) {
    const buf = zlib.gzipSync(body, { level: 5 });
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-encoding': 'gzip', vary: 'Accept-Encoding', 'content-length': buf.length });
    res.end(buf);
  } else {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(body) });
    res.end(body);
  }
}
/* 服务事件环（最近 200 条）：活动面板 / 诊断 */
const serverEvents = [];
function pushEvent(kind, text, extra) {
  try {
    serverEvents.unshift({ at: Date.now(), kind: String(kind || 'info'), text: String(text || '').slice(0, 300), ...(extra && typeof extra === 'object' ? extra : {}) });
    if (serverEvents.length > 200) serverEvents.length = 200;
  } catch { /* ignore */ }
}
function mimeOf(file) {
  const ext = path.extname(file).toLowerCase();
  return ({
    '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.glb': 'model/gltf-binary',
    '.gltf': 'model/gltf+json', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.wasm': 'application/wasm', '.map': 'application/json',
    '.txt': 'text/plain; charset=utf-8', '.bin': 'application/octet-stream', '.vox': 'application/octet-stream',
  })[ext] || 'application/octet-stream';
}
/* 静态文件：ETag → 304；文本类（js/css/html/json/svg）走 gzip + 内存缓存，首屏体积约降到 1/4 */
const _staticGz = new Map();
function sendStatic(req, res, full, cacheControl) {
  let st;
  try { st = fs.statSync(full); } catch { res.writeHead(404); res.end('Not found'); return; }
  const type = mimeOf(full);
  const etag = `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
  const headers = { 'content-type': type, 'cache-control': cacheControl, etag };
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); res.end(); return; }
  const compressible = st.size > 1024 && /^(text\/|application\/(javascript|json|wasm)|image\/svg)/i.test(type);
  const ae = String(req.headers['accept-encoding'] || '');
  if (compressible && /\bgzip\b/.test(ae)) {
    let hit = _staticGz.get(full);
    if (!hit || hit.mtimeMs !== st.mtimeMs || hit.size !== st.size) {
      try {
        hit = { mtimeMs: st.mtimeMs, size: st.size, buf: zlib.gzipSync(fs.readFileSync(full), { level: 6 }) };
        _staticGz.set(full, hit);
        if (_staticGz.size > 600) _staticGz.delete(_staticGz.keys().next().value);
      } catch { hit = null; }
    }
    if (hit) {
      headers['content-encoding'] = 'gzip'; headers['vary'] = 'Accept-Encoding'; headers['content-length'] = hit.buf.length;
      res.writeHead(200, headers); res.end(hit.buf); return;
    }
  }
  headers['content-length'] = st.size;
  res.writeHead(200, headers);
  fs.createReadStream(full).pipe(res);
}

function readBody(req, limit = 64 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('请求体过大')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch (e) { reject(new Error('无效的 JSON: ' + e.message)); }
    });
    req.on('error', reject);
  });
}
function safeJoin(base, rel) {
  const full = path.resolve(base, rel || '.');
  if (full !== path.resolve(base) && !full.startsWith(path.resolve(base) + path.sep)) throw new Error('非法路径');
  return full;
}
function slugifyPkg(name, fallback) {
  const s = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').replace(/^[^a-z]+/, '');
  return s && s.length <= 40 ? s : fallback || ('box3-game-' + Date.now().toString(36));
}
function safeFileName(name) {
  return String(name || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);
}

/* ------------------------------- 配置 & 项目表 ------------------------------- */

function loadConfig() {
  let cfg = {};
  try { cfg = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch { /* 首次运行 */ }
  if (!Array.isArray(cfg.projects)) cfg.projects = [];
  if (!cfg.workspace || !path.isAbsolute(cfg.workspace)) cfg.workspace = DEFAULT_WORKSPACE;
  // 过滤已不存在的项目
  cfg.projects = cfg.projects.filter((p) => p && p.path && fs.existsSync(p.path));
  return cfg;
}
function saveConfig(cfg) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2));
}
function registerProject(projectPath) {
  const cfg = loadConfig();
  const abs = path.resolve(projectPath);
  let item = cfg.projects.find((p) => path.resolve(p.path) === abs);
  if (!item) {
    item = { path: abs, name: path.basename(abs), addedAt: Date.now() };
    cfg.projects.push(item);
  }
  item.lastOpenedAt = Date.now();
  saveConfig(cfg);
  return item;
}
function getProject(id) {
  const cfg = loadConfig();
  const item = cfg.projects.find((p) => hashId(p.path) === id);
  if (!item) throw new Error('项目不存在或已被移除');
  if (!fs.existsSync(item.path)) throw new Error('项目目录不存在: ' + item.path);
  return { ...item, id };
}
function projectSummary(p) {
  let title = p.name, kind = 'box3', map = null;
  try {
    const bp = JSON.parse(fs.readFileSync(path.join(p.path, 'boxplay.json'), 'utf8'));
    title = bp?.metadata?.title || p.name;
  } catch { /* 非标准 boxplay 项目 */ }
  try {
    const mm = JSON.parse(fs.readFileSync(path.join(p.path, 'map', 'meta.json'), 'utf8'));
    if (mm && mm.kind === 'godao-map') {
      kind = 'map';
      title = mm.displayName || title;
      map = {
        displayName: mm.displayName, voxels: mm.voxels, distinct: mm.distinct, shape: mm.shape,
        exportTime: mm.exportTime, mapId: mm.mapId, updatedAt: mm.updatedAt || mm.importedAt || 0,
        importedAt: mm.importedAt || 0, lastPublish: mm.lastPublish || null,
      };
    }
  } catch { /* 普通 Box3 项目 */ }
  // 1.10.0：Box3 导入工程（.boxproject → src/scene/index.json + maps/<id>/{terrain,config,presentation,media}.json）
  if (kind !== 'map') {
    try {
      const bidx = box3ImportIndex(p.path);
      if (bidx) {
        const mid = box3EntryMapId(bidx);
        const mm = bidx.maps.find((x) => String(x.id || x.mapId) === mid) || bidx.maps[0];
        const tfile = path.join(p.path, 'src', 'scene', 'maps', mid, 'terrain.json');
        const terrain = readJsonAbs(tfile);
        const st = box3TerrainStats(terrain);
        let mtime = 0; try { mtime = fs.statSync(tfile).mtimeMs || 0; } catch { /* ignore */ }
        if (mm && mm.name) title = mm.name;
        map = {
          box3Import: true, displayName: (mm && mm.name) || title, mapId: mid,
          voxels: st.voxels, distinct: st.distinct, shape: st.shape,
          scenes: bidx.maps.map((x) => String(x.id || x.mapId)),
          importedAt: p.addedAt || 0, updatedAt: mtime, exportTime: '', lastPublish: null,
        };
      }
    } catch { /* ignore */ }
  }
  const pid = hashId(p.path);
  const coverFile = path.join(p.path, 'map', 'cover.png');
  let cover = null;
  try { if (fs.existsSync(coverFile)) cover = `/api/projects/${pid}/cover?v=${Math.floor(fs.statSync(coverFile).mtimeMs)}`; } catch { /* ignore */ }
  return {
    id: pid, name: p.name, title, path: p.path, kind, map,
    addedAt: p.addedAt || 0, lastOpenedAt: p.lastOpenedAt || 0, cover,
    isBox3: fs.existsSync(path.join(p.path, 'src')) || fs.existsSync(path.join(p.path, 'package.json')),
    hasNodeModules: fs.existsSync(path.join(p.path, 'node_modules', '@boxplay', 'box3')),
  };
}

/* ------------------------------ 个人资料 / 发布记录 ------------------------------ */

const DEFAULT_PROFILE = { name: '老攸', handle: '@laoyou', tag: '电玩猫', avatar: 'neko' };
function getProfile() {
  const cfg = loadConfig();
  return { ...DEFAULT_PROFILE, ...(cfg.profile || {}) };
}
function saveProfile(patch = {}) {
  const cfg = loadConfig();
  const cur = { ...DEFAULT_PROFILE, ...(cfg.profile || {}) };
  const next = { ...cur };
  for (const k of ['name', 'handle', 'tag']) {
    if (typeof patch[k] === 'string' && patch[k].trim()) next[k] = patch[k].trim().slice(0, 24);
  }
  if (typeof patch.handle === 'string' && patch.handle.trim() && !next.handle.startsWith('@')) next.handle = '@' + next.handle.replace(/^@+/, '');
  if (typeof patch.avatar === 'string' && /^[a-z0-9_-]{1,20}$/.test(patch.avatar)) next.avatar = patch.avatar;
  cfg.profile = next;
  saveConfig(cfg);
  return next;
}
function loadPublishes() {
  try { const a = JSON.parse(fs.readFileSync(PUBLISH_FILE, 'utf8')); return Array.isArray(a) ? a : []; } catch { return []; }
}
function savePublishes(list) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true });
  fs.writeFileSync(PUBLISH_FILE, JSON.stringify(list, null, 2));
}
function dirFileSize(dir) {
  let total = 0;
  try {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const f = path.join(dir, e.name);
      total += e.isDirectory() ? dirFileSize(f) : (fs.statSync(f).size || 0);
    }
  } catch { /* ignore */ }
  return total;
}
function revealPath(dir) {
  try {
    if (process.platform === 'darwin') { execFile('open', ['-R', dir], () => {}); return true; }
    if (IS_WIN) { execFile('explorer.exe', ['/select,' + dir], () => {}); return true; }
    execFile('xdg-open', [path.dirname(dir)], () => {}); return true;
  } catch { return false; }
}
function openExternal(url) {
  if (process.platform === 'darwin') execFile('open', [url], () => {});
  else if (IS_WIN) execFile('cmd', ['/c', 'start', '', url], () => {});
  else execFile('xdg-open', [url], () => {});
}

/* ------------------------------ 神岛地图导出包导入 ------------------------------ */

function findMapCandidates(dir, depth = 0, out = []) {
  if (depth > 4) return out;
  try {
    if (fs.existsSync(path.join(dir, 'voxel-sparse.gz'))) { out.push(dir); return out; }
    for (const sub of ['terrain', 'build']) {
      if (fs.existsSync(path.join(dir, sub, 'voxel-sparse.gz'))) { out.push(path.join(dir, sub)); return out; }
    }
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      if (e.name.startsWith('.') || e.name === '__MACOSX' || e.name === 'public' || e.name === 'node_modules') continue;
      findMapCandidates(path.join(dir, e.name), depth + 1, out);
    }
  } catch { /* ignore */ }
  return out;
}

/**
 * 把「神岛地图导出包」（zip 或文件夹）导入成 Box3 Studio 工程：
 *   <项目>/map/voxel-sparse.gz  体素数据（编辑后写回这里）
 *   <项目>/map/meta.json        形状 / 体素数 / 名称等摘要
 *   <项目>/config、meta、assets/scripts、public/images …
 */
function importGodaoMap(sourcePath) {
  const src = path.resolve(sourcePath);
  if (!fs.existsSync(src)) throw new Error('找不到所选文件或文件夹');
  let scanDir = src;
  let tempDir = null;
  try {
    const st = fs.statSync(src);
    if (st.isFile()) {
      if (!/\.zip$/i.test(src)) throw new Error('只支持 .zip 导出包或文件夹');
      tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'box3map-'));
      let r;
      if (IS_WIN) {
        const q = (x) => String(x).replace(/'/g, "''");
        const ps = `Expand-Archive -LiteralPath '${q(src)}' -DestinationPath '${q(tempDir)}' -Force`;
        r = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8', timeout: 180000 });
        if (r.status !== 0) throw new Error('解压 zip 失败：' + String(r.stderr || '').slice(0, 300));
      } else {
        r = spawnSync('ditto', ['-x', '-k', src, tempDir], { encoding: 'utf8', timeout: 180000 });
        if (r.status !== 0) throw new Error('解压 zip 失败：' + String(r.stderr || '').slice(0, 300));
      }
      scanDir = tempDir;
    } else if (!st.isDirectory()) {
      throw new Error('不支持的路径类型');
    }
    const cands = findMapCandidates(scanDir);
    if (!cands.length) throw new Error('没有找到神岛地图导出包（缺少 voxel-sparse.gz）');
    const root = cands.find((d) => !/怀旧/.test(d)) || cands[0];
    const readTxt = (f, fb = '') => { try { return fs.readFileSync(f, 'utf8').trim() || fb; } catch { return fb; } };
    const displayName = readTxt(path.join(root, 'meta', 'displayName.txt'))
      || readTxt(path.join(root, 'config', 'mapName.txt'))
      || readTxt(path.join(root, 'project', 'name.txt'))
      || path.basename(root).replace(/^\[|\]$/g, '');
    const mapId = readTxt(path.join(root, 'meta', 'mapId.txt')) || readTxt(path.join(root, 'project', 'id.txt'));
    const exportTime = readTxt(path.join(root, 'meta', 'exportTime.txt'));

    // 解析体素载荷头（校验 + 统计）
    const gzPath = path.join(root, 'voxel-sparse.gz');
    const payload = JSON.parse(zlib.gunzipSync(fs.readFileSync(gzPath)).toString('utf8'));
    if (!Array.isArray(payload.indices) || !Array.isArray(payload.data)) throw new Error('voxel-sparse.gz 格式不正确（缺少 indices/data）');
    const shape = payload.shape || [256, 64, 256];
    const stride = payload.stride || [1, shape[0], shape[0] * shape[1]];
    const voxels = payload.indices.length;
    const distinct = new Set(payload.data).size;

    const cfg = loadConfig();
    fs.mkdirSync(cfg.workspace, { recursive: true });
    const base = safeFileName(displayName) || '神岛地图';
    let dest = path.join(cfg.workspace, base), n = 2;
    while (fs.existsSync(dest)) dest = path.join(cfg.workspace, `${base}-${n++}`);
    fs.mkdirSync(path.join(dest, 'map'), { recursive: true });
    fs.copyFileSync(gzPath, path.join(dest, 'map', 'voxel-sparse.gz'));
    const copies = [['config', 'config'], ['meta', 'meta'], ['assets', 'assets'], ['scripts', 'scripts'], ['project', 'project']];
    for (const [a, b] of copies) {
      const s = path.join(root, a);
      if (fs.existsSync(s) && fs.statSync(s).isDirectory() && !fs.existsSync(path.join(dest, b))) {
        fs.cpSync(s, path.join(dest, b), { recursive: true });
      }
    }
    // 旧布局：json/ 等价于 config/
    if (!fs.existsSync(path.join(dest, 'config')) && fs.existsSync(path.join(root, 'json'))) {
      fs.cpSync(path.join(root, 'json'), path.join(dest, 'config'), { recursive: true });
    }
    // 兄弟目录 public/ 里的贴图与模型（导出包的公共资源）
    const pubDirs = [path.join(path.dirname(root), 'public'), path.join(root, '..', 'public')];
    for (const pub of pubDirs) {
      for (const sub of ['images', 'gltf', 'lut', 'snow', 'audios', 'models']) {
        const s = path.join(pub, sub);
        if (pub !== path.resolve(root) && fs.existsSync(s) && fs.statSync(s).isDirectory()) {
          const d = path.join(dest, 'public', sub);
          if (!fs.existsSync(d)) fs.cpSync(s, d, { recursive: true });
        }
      }
    }
    // 旧布局：脚本在 <root>/scripts 或 <root>/code
    for (const alt of ['code']) {
      const s = path.join(root, alt);
      if (fs.existsSync(s) && !fs.existsSync(path.join(dest, 'scripts'))) fs.cpSync(s, path.join(dest, 'scripts'), { recursive: true });
    }
    const meta = {
      kind: 'godao-map', name: base, displayName, mapId, exportTime,
      shape, stride, origin: payload.origin || [0, 0, 0], dir: payload.dir || [1, 1, 1],
      voxels, distinct, importedAt: Date.now(), updatedAt: 0,
      sizeBytes: fs.statSync(gzPath).size, source: src, sourceDir: root,
    };
    // 从编辑器世界存档里补上实体摆放（模型真实位置/朝向/缩放）
    attachEntitiesToProject(dest, meta);
    fs.writeFileSync(path.join(dest, 'map', 'meta.json'), JSON.stringify(meta, null, 2));
    const item = registerProject(dest);
    return { project: projectSummary(item) };
  } finally {
    if (tempDir) { try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore */ } }
  }
}

function readJsonRel(projectPath, rel, fallback = null) {
  try { return JSON.parse(fs.readFileSync(path.join(projectPath, rel), 'utf8')); } catch { return fallback; }
}

/** 神岛地图工程资源摘要：音乐 / 图片 / 模型 / 界面树 / 环境（天气） */
/* ----------------------- 1.10.0：Box3 导入工程（.boxproject）全量解析 ----------------------- */
function readJsonAbs(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } }
/** 读取 src/scene/index.json：BoxPlay CLI `import .boxproject` 产出的 Box3 场景工程 */
function box3ImportIndex(projectPath) {
  const idx = readJsonAbs(path.join(projectPath, 'src', 'scene', 'index.json'));
  if (!idx || !Array.isArray(idx.maps)) return null;
  const maps = idx.maps.filter((m) => m && (m.id || m.mapId));
  if (!maps.length) return null;
  if (!fs.existsSync(path.join(projectPath, 'src', 'scene', 'maps'))) return null;
  return { entry: String(idx.entry || maps[0].id || maps[0].mapId), maps };
}
function box3EntryMapId(idx) {
  const ids = idx.maps.map((m) => String(m.id || m.mapId));
  const e = String(idx.entry || '');
  return ids.includes(e) ? e : ids[0];
}
function box3TerrainStats(terrain) {
  const out = { voxels: 0, distinct: 0, shape: null };
  if (!terrain || !Array.isArray(terrain.palette)) return out;
  const palette = terrain.palette, patterns = Array.isArray(terrain.patterns) ? terrain.patterns : [], chunks = Array.isArray(terrain.chunks) ? terrain.chunks : [];
  if (Array.isArray(terrain.shape) && terrain.shape.length === 3) out.shape = terrain.shape.map(Number);
  const names = new Set();
  for (const ch of chunks) {
    if (!Array.isArray(ch) || ch.length < 4) continue;
    const pat = patterns[Number(ch[3]) | 0];
    if (!Array.isArray(pat)) continue;
    for (let i = 0; i + 6 < pat.length; i += 7) {
      const w = pat[i + 3], h = pat[i + 4], d = pat[i + 5], v = pat[i + 6] | 0;
      const block = palette[v >> 2];
      if (!block || block === 'air' || w <= 0 || h <= 0 || d <= 0) continue;
      out.voxels += w * h * d;
      names.add(block);
    }
  }
  out.distinct = names.size;
  return out;
}
/** 解析 src/assets.ts 里的 BoxPlay 素材 key → imported-media 哈希文件映射 */
function parseBox3AssetsMap(projectPath) {
  const map = {};
  try {
    const txt = fs.readFileSync(path.join(projectPath, 'src', 'assets.ts'), 'utf8');
    const re = /"(box3_[a-z]+_\d+)"\s*:\s*\{[^}]*?imported-media\/([^"']+)"/g;
    let m;
    while ((m = re.exec(txt))) map[m[1]] = { rel: 'src/imported-media/' + m[2], file: m[2] };
  } catch { /* 没有 assets.ts 时按目录名兜底 */ }
  return map;
}
function arrToRgb(a, fallback) {
  if (Array.isArray(a) && a.length >= 3) {
    const mx = Math.max(Number(a[0]) || 0, Number(a[1]) || 0, Number(a[2]) || 0);
    if (mx > 0) { const s = mx <= 1 ? 1 : 255; return { r: (Number(a[0]) || 0) / s, g: (Number(a[1]) || 0) / s, b: (Number(a[2]) || 0) / s }; }
  }
  return fallback;
}
function hexToRgbObj(hex, fallback) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return fallback;
  return { r: parseInt(m[1].slice(0, 2), 16) / 255, g: parseInt(m[1].slice(2, 4), 16) / 255, b: parseInt(m[1].slice(4, 6), 16) / 255 };
}
function rgbToHex(c) {
  const f = (v) => Math.round(Math.max(0, Math.min(1, Number(v) || 0)) * 255).toString(16).padStart(2, '0');
  return '#' + f(c?.r) + f(c?.g) + f(c?.b);
}
/** Box3 config.environment + presentation.weather → 神岛风格 environment（供天气面板实时预览） */
function box3EnvToGodao(env = {}, weather = {}, cfg = {}) {
  const e = env || {}, w = weather || {};
  const white = { r: 1, g: 1, b: 1 };
  const sky = e.skyLight || {};
  const wr = w.rain || {}, ws = w.snow || {};
  const rv = Array.isArray(wr.velocity) ? wr.velocity : [0, -9, 0];
  const sv = Array.isArray(ws.velocity) ? ws.velocity : [0, -0.25, 0];
  const rsz = Array.isArray(wr.size) ? wr.size : [0.5, 0.5];
  const ssz = Array.isArray(ws.size) ? ws.size : [0.5, 0.1];
  return {
    fog: {
      fogColor: hexToRgbObj(e.fog?.tint, { r: 0.8, g: 0.72, b: 0.72 }),
      fogDensity: Number(e.fog?.density) || 0,
      fogStartDistance: Number(e.fog?.start) || 0,
      maxFog: Number(e.fog?.max) || 0.5,
      fogHeightFalloff: Number(e.fog?.falloff) || 0,
      fogHeightOffset: Number(e.fog?.height) || 0,
    },
    rain: {
      color: arrToRgb(wr.color, white),
      density: Number(wr.density) || 0,
      speed: Math.max(0.1, Math.abs(Number(rv[1]) || 9)),
      size: { w: Number(rsz[0]) || 0.5, h: Number(rsz[1]) || 0.5 },
      interference: 0,
      direction: { x: Number(rv[0]) || 0, y: Math.max(0.1, Math.abs(Number(rv[1]) || 9)), z: Number(rv[2]) || 0 },
    },
    snow: {
      color: arrToRgb(ws.color, white),
      density: Number(ws.density) || 0,
      fallSpeed: Math.max(0.05, Math.abs(Number(sv[1]) || 0.25)),
      spinSpeed: Number(ws.spin) || 0,
      size: { w: Number(ssz[0]) || 0.5, h: Number(ssz[1]) || 0.1 },
    },
    sky: {
      skyTop: arrToRgb(sky.skyTop, { r: 0.35, g: 0.55, b: 0.85 }),
      skyFront: arrToRgb(sky.skyFront, { r: 0.6, g: 0.75, b: 0.9 }),
      sunColor: arrToRgb(e.sunColor, { r: 1, g: 0.95, b: 0.8 }),
      globalLight: Number(e.globalLight) || 0,
      gamma: Number(e.gamma) || 1,
      sunPhase: Number(e.timeOfDay) || 0,
      lunarPhase: 0,
      skyType: e.lightMode === 'natural' ? 0 : 1,
    },
    drawDistance: Number(cfg.range) || 512,
  };
}
/** 天气面板编辑后的神岛风格 environment → 写回 Box3 config.environment / presentation.weather */
function godaoEnvToBox3(prevEnv, prevWeather, g) {
  const env = JSON.parse(JSON.stringify(prevEnv || {}));
  const w = JSON.parse(JSON.stringify(prevWeather || {}));
  if (g?.fog) {
    env.fog = {
      ...(env.fog || {}),
      tint: rgbToHex(g.fog.fogColor), start: Number(g.fog.fogStartDistance) || 0, height: Number(g.fog.fogHeightOffset) || 0,
      falloff: Number(g.fog.fogHeightFalloff) || 0, density: Number(g.fog.fogDensity) || 0, max: Number(g.fog.maxFog) || 0.5,
    };
  }
  if (g?.sky) {
    const sky = g.sky;
    env.skyLight = { ...(env.skyLight || {}), skyTop: [sky.skyTop?.r || 0, sky.skyTop?.g || 0, sky.skyTop?.b || 0], skyFront: [sky.skyFront?.r || 0, sky.skyFront?.g || 0, sky.skyFront?.b || 0] };
    env.sunColor = [sky.sunColor?.r || 0, sky.sunColor?.g || 0, sky.sunColor?.b || 0];
    env.gamma = Number(sky.gamma) || 1; env.globalLight = Number(sky.globalLight) || 0;
    env.timeOfDay = Math.max(0, Math.min(1, Number(sky.sunPhase) || 0));
    env.lightMode = Number(sky.skyType) === 0 ? 'natural' : (env.lightMode || 'natural');
  }
  if (g?.rain) {
    w.rain = {
      ...(w.rain || {}), density: Number(g.rain.density) || 0,
      size: [Number(g.rain.size?.w) || 0.5, Number(g.rain.size?.h) || 0.5],
      color: [g.rain.color?.r || 1, g.rain.color?.g || 1, g.rain.color?.b || 1, 1],
      velocity: [Number(g.rain.direction?.x) || 0, -Math.max(0.1, Math.abs(Number(g.rain.direction?.y) || 9)), Number(g.rain.direction?.z) || 0],
    };
  }
  if (g?.snow) {
    w.snow = {
      ...(w.snow || {}), density: Number(g.snow.density) || 0,
      size: [Number(g.snow.size?.w) || 0.5, Number(g.snow.size?.h) || 0.1],
      color: [g.snow.color?.r || 1, g.snow.color?.g || 1, g.snow.color?.b || 1, 1],
      spin: Number(g.snow.spinSpeed) || 0,
      velocity: [0, -Math.max(0.05, Math.abs(Number(g.snow.fallSpeed) || 0.25)), 0],
    };
  }
  return { environment: env, weather: w };
}
/** Box3 presentation.nodes → 神岛 uiTree 结构（界面面板可直接预览） */
function box3NodesToGodaoUi(nodes) {
  if (!Array.isArray(nodes) || !nodes.length) return null;
  const out = {};
  let seq = 1;
  out['0'] = { id: '0', name: 'HUD 根节点', type: 0, parentId: null, childrenIds: [], value: { type: 'screen', data: { enable: true, layout: { type: 'free' }, data: {} } } };
  const conv = (n, parentId) => {
    const id = String(seq++);
    const childrenIds = [];
    const t = n && n.text && typeof n.text === 'object' ? n.text : null;
    const img = n && n.image && typeof n.image === 'object' ? n.image : null;
    const bg = Array.isArray(n.background) ? n.background : [0, 0, 0];
    const d = {
      type: t ? 'text' : img ? 'image' : 'box',
      visible: n.visible !== false,
      position: n.position || { offset: [0, 0], ratio: [0, 0] },
      size: n.size || { offset: [100, 100], ratio: [0, 0] },
      anchor: Array.isArray(n.anchor) ? n.anchor : [0, 0],
      zIndex: Number(n.z) || 0,
      backgroundColor: [Number(bg[0]) || 0, Number(bg[1]) || 0, Number(bg[2]) || 0],
      backgroundOpacity: n.backgroundOpacity ?? n.opacity ?? (Number(bg[3]) || 0),
    };
    if (t) {
      d.textContent = t.value == null ? '' : String(t.value);
      d.textFontSize = Number(t.size) || 18;
      d.textLineHeight = 1.2;
      d.textXAlignment = Number(t.align) || 0;
      d.textYAlignment = Number(t.vertical) || 0;
      d.autoWordWrap = !!t.wrap;
      d.autoResize = 0;
      if (Array.isArray(t.color)) d.textColor = t.color.slice(0, 3);
      if (t.opacity != null) d.textOpacity = Number(t.opacity);
    }
    if (img) {
      d.image = String(img.key || img.value || '');
      d.imageDisplayMode = Number(img.fit) || 0;
      d.imageOpacity = img.opacity == null ? 1 : Number(img.opacity);
    }
    const node = {
      id, name: n.name || (t ? (t.value ? String(t.value).slice(0, 24) : '文本') : img ? '图片' : '容器'),
      type: 1, parentId, childrenIds, value: { type: 'element', data: { type: d.type, data: d } },
    };
    out[id] = node;
    for (const c of Array.isArray(n.children) ? n.children : []) childrenIds.push(conv(c, id));
    return id;
  };
  for (const n of nodes) out['0'].childrenIds.push(conv(n, '0'));
  return { tree: out, count: seq - 1 };
}
/** Box3 导入工程的完整资产（音乐 / 图片 / 模型 / 界面 / 天气 / 音效），对齐 /map/assets 返回结构 */
function box3ImportAssets(projectPath, idx) {
  const mapId = box3EntryMapId(idx);
  const mdir = path.join(projectPath, 'src', 'scene', 'maps', mapId);
  const pid = hashId(projectPath);
  const mediaDoc = readJsonAbs(path.join(mdir, 'media.json')) || {};
  const mediaMap = mediaDoc && typeof mediaDoc.media === 'object' && mediaDoc.media ? mediaDoc.media : (mediaDoc && typeof mediaDoc === 'object' ? mediaDoc : {});
  const keyTo = parseBox3AssetsMap(projectPath);
  const urlOf = (rel) => `/api/projects/${pid}/asset/` + rel.split('/').map(encodeURIComponent).join('/');
  const audios = [], pictures = [], keyName = {};
  for (const [orig, key] of Object.entries(mediaMap)) {
    if (typeof key !== 'string') continue;
    const target = keyTo[key];
    const rel = target ? target.rel : '';
    const abs = rel ? path.join(projectPath, rel) : '';
    const exists = !!abs && fs.existsSync(abs) && fs.statSync(abs).isFile();
    const size = exists ? fs.statSync(abs).size : 0;
    const url = exists ? urlOf(rel) : '';
    if (/\.(mp3|wav|ogg|m4a|aac|flac)$/i.test(orig) || /^box3_audio_/.test(key)) {
      const label = orig.replace(/^audio\//, '');
      audios.push({ file: label, label, key, exists, size, updateAt: 0, url });
      keyName[key] = label;
    } else {
      pictures.push({ file: orig.split('/').pop() || orig, key, exists, url });
    }
  }
  audios.sort((a, b) => a.label.localeCompare(b.label, 'zh-Hans-CN'));
  const cfg = readJsonAbs(path.join(mdir, 'config.json')) || {};
  const pres = readJsonAbs(path.join(mdir, 'presentation.json')) || {};
  const plDoc = readJsonAbs(path.join(mdir, 'placements.json'));
  let placements = [];
  if (Array.isArray(plDoc)) placements = plDoc;
  else if (plDoc && typeof plDoc === 'object') placements = Array.isArray(plDoc.placements) ? plDoc.placements : Object.values(plDoc.placements && typeof plDoc.placements === 'object' ? plDoc.placements : plDoc).filter((x) => x && typeof x === 'object');
  const modelsDoc = readJsonAbs(path.join(projectPath, 'src', 'scene', 'models.json')) || {};
  const voxaCfg = readJsonAbs(path.join(projectPath, 'config', 'boxplay-voxa.json')) || {};
  const modelNames = new Set();
  const addNames = (obj) => { if (obj && typeof obj === 'object') for (const k of Object.keys(obj)) modelNames.add(k); };
  addNames(modelsDoc.models && typeof modelsDoc.models === 'object' ? modelsDoc.models : modelsDoc);
  addNames(voxaCfg.models);
  for (const p of placements) { if (p && (p.model || p.modelId || p.mesh)) modelNames.add(String(p.model || p.modelId || p.mesh)); }
  const models = [...modelNames].map((name) => ({ name, files: [], gltf: null, bounds: null, version: null, size: 0, box3: true }));
  const ui = box3NodesToGodaoUi(pres.nodes);
  const ambientSound = {};
  for (const [ev, s] of Object.entries(pres.sounds || {})) {
    if (!s || typeof s !== 'object') continue;
    ambientSound[ev] = { sample: keyName[s.key] || '', gain: s.gain ?? 1, pitch: s.rate ?? 1, radius: s.radius ?? null };
  }
  return {
    box3Import: true, mapId, source: 'box3-import',
    audios, pictures, models,
    entities: [], entitiesCount: 0, entitiesSource: '',
    uiTree: ui ? ui.tree : null, uiTreeCount: ui ? ui.count : 0,
    environment: box3EnvToGodao(cfg.environment, pres.weather, cfg),
    ambientSound,
    hasMap: false,
    placementsCount: placements.length,
    box3Raw: { environment: cfg.environment || {}, weather: pres.weather || {} },
    box3Config: { spawn: cfg.spawn || null, range: cfg.range, cameraFov: cfg.cameraFov, cameraDistance: cfg.cameraDistance, timeOfDay: cfg.environment?.timeOfDay ?? null, mediaCount: audios.length + pictures.length, soundsCount: Object.keys(pres.sounds || {}).length, nodesCount: Array.isArray(pres.nodes) ? pres.nodes.length : 0 },
  };
}

function scanMapAssets(projectPath) {
  const b3idx = (!fs.existsSync(path.join(projectPath, 'map', 'meta.json'))) ? box3ImportIndex(projectPath) : null;
  if (b3idx) { try { return box3ImportAssets(projectPath, b3idx); } catch { /* 退回空结构 */ } }
  const audiosDir = path.join(projectPath, 'public', 'audios');
  const imagesDir = path.join(projectPath, 'public', 'images');
  const modelsDir = path.join(projectPath, 'public', 'models');
  const audioCfg = readJsonRel(projectPath, 'config/audioAssets.json', {}) || {};
  const picCfg = readJsonRel(projectPath, 'config/pictureAssets.json', {}) || {};
  const audios = [];
  const seenA = new Set();
  for (const [key, meta] of Object.entries(audioCfg)) {
    const file = path.basename(key);
    const full = path.join(audiosDir, file);
    const exists = fs.existsSync(full);
    seenA.add(file);
    audios.push({ file, key, exists, size: exists ? fs.statSync(full).size : (meta.size || 0), updateAt: meta.updateAt || 0 });
  }
  if (fs.existsSync(audiosDir)) {
    for (const f of fs.readdirSync(audiosDir)) {
      if (seenA.has(f) || f.startsWith('.')) continue;
      const full = path.join(audiosDir, f);
      if (fs.statSync(full).isFile()) audios.push({ file: f, key: f, exists: true, size: fs.statSync(full).size, updateAt: 0 });
    }
  }
  audios.sort((a, b) => a.file.localeCompare(b.file, 'zh-Hans-CN'));
  const pictures = [];
  const seenP = new Set();
  for (const key of Object.keys(picCfg)) {
    const file = path.basename(key);
    seenP.add(file);
    const exists = fs.existsSync(path.join(imagesDir, file));
    pictures.push({ file, key, exists });
  }
  if (fs.existsSync(imagesDir)) {
    for (const f of fs.readdirSync(imagesDir)) {
      if (seenP.has(f) || f.startsWith('.')) continue;
      if (fs.statSync(path.join(imagesDir, f)).isFile()) pictures.push({ file: f, key: f, exists: true });
    }
  }
  const models = [];
  if (fs.existsSync(modelsDir)) {
    for (const name of fs.readdirSync(modelsDir)) {
      const dir = path.join(modelsDir, name);
      if (!fs.statSync(dir).isDirectory() || name.startsWith('.')) continue;
      const files = fs.readdirSync(dir);
      const gltf = files.find((f) => f.toLowerCase().endsWith('.gltf'));
      const glb = files.find((f) => f.toLowerCase().endsWith('.glb'));
      const jsonName = files.find((f) => f.toLowerCase().endsWith('.json'));
      let bounds = null, version = null;
      if (jsonName) {
        try { const j = JSON.parse(fs.readFileSync(path.join(dir, jsonName), 'utf8')); bounds = j.bounds || null; version = j.version ?? null; } catch { /* ignore */ }
      }
      let size = 0;
      for (const f of files) { try { size += fs.statSync(path.join(dir, f)).size; } catch { /* ignore */ } }
      models.push({ name, files, gltf: gltf || glb || null, bounds, version, size });
    }
  }
  models.sort((a, b) => Number(!!b.gltf) - Number(!!a.gltf) || a.name.localeCompare(b.name, 'zh-Hans-CN'));
  const uiTree = readJsonRel(projectPath, 'config/uiTree.json', null);
  const environment = readJsonRel(projectPath, 'config/environment.json', null);
  const ambientSound = readJsonRel(projectPath, 'config/ambientSound.json', null);
  const entDoc = readJsonRel(projectPath, 'map/entities.json', null);
  const entities = entDoc && Array.isArray(entDoc.entities) ? entDoc.entities : [];
  return {
    audios, pictures, models,
    entities, entitiesCount: entities.length, entitiesSource: entDoc?.source || '',
    uiTree, uiTreeCount: uiTree ? Object.keys(uiTree).length : 0,
    environment, ambientSound,
    hasMap: fs.existsSync(path.join(projectPath, 'map', 'meta.json')),
  };
}

/* --------------------------- 场景实体摆放（模型真实位置） --------------------------- */
// 神岛导出包本身不带实体树（只有模型资产 public/models/*），实体树在 dao3 工程的 blobs 里是空的，
// 真正的位置在老攸编辑器（dao3编辑器复刻）的世界存档 server/data/worlds/<id>.json.gz → meta.entities：
//   { mesh, position:[x,y,z], orientation:[x,y,z,w], scale:[x,y,z], bounds:[x,y,z] … } 1 单位 = 1 格。
const EDITOR_WORLD_DIRS = [
  path.join(HOME, 'Desktop', 'dao3编辑器复刻', 'server', 'data', 'worlds'),
  path.join(HOME, 'Desktop', 'dao3编辑器复刻_副本', 'server', 'data', 'worlds'),
  path.join(HOME, 'Desktop', 'DAO3-便携包', 'server', 'data', 'worlds'),
];
const ENTITY_KEEP = ['id', 'name', 'mesh', 'meshId', 'position', 'orientation', 'scale', 'bounds', 'meshInvisible', 'parentId', 'tags'];
function slimEntities(list) {
  const out = [];
  for (const e of list || []) {
    if (!e || !e.mesh || !Array.isArray(e.position)) continue;
    const o = {};
    for (const k of ENTITY_KEEP) if (e[k] !== undefined && e[k] !== null) o[k] = e[k];
    out.push(o);
  }
  return out;
}
function writeEntitiesFile(dest, entities, extra = {}) {
  const body = { version: 1, count: entities.length, entities, ...extra };
  fs.writeFileSync(path.join(dest, 'map', 'entities.json'), JSON.stringify(body));
  return body.count;
}
/** 在老攸编辑器的世界存档里按 mapId / 地图名找同一张图，取 meta.entities（真实摆放） */
function readEditorWorldEntities(mapId, displayName) {
  const wantId = String(mapId || '').trim();
  const wantName = String(displayName || '').trim();
  const files = [];
  for (const dir of EDITOR_WORLD_DIRS) {
    try {
      for (const f of fs.readdirSync(dir)) if (f.endsWith('.json.gz')) files.push(path.join(dir, f));
    } catch { /* 该编辑器不存在 */ }
  }
  // 先挑 mapId 对得上的（最快），没有再按名字
  let nameHit = null;
  for (const f of files) {
    let txt;
    try { txt = zlib.gunzipSync(fs.readFileSync(f)).toString('utf8'); } catch { continue; }
    const mid = (txt.match(/"mapId"\s*:\s*"(\d+)"/) || [])[1] || '';
    if (!mid) continue;
    if (wantId && mid !== wantId) continue;
    const nm = (txt.match(/"meta"\s*:\s*\{\s*"name"\s*:\s*"([^"]*)"/) || [])[1] || '';
    if (wantId && mid === wantId) {
      try {
        const w = JSON.parse(txt);
        const ents = slimEntities(w?.meta?.entities);
        if (ents.length) return { entities: ents, mapId: mid, name: nm, file: f };
      } catch { /* ignore */ }
    } else if (!nameHit && wantName && nm === wantName) nameHit = f;
  }
  if (nameHit) {
    try {
      const w = JSON.parse(zlib.gunzipSync(fs.readFileSync(nameHit)).toString('utf8'));
      const ents = slimEntities(w?.meta?.entities);
      if (ents.length) return { entities: ents, mapId: String(w?.meta?.mapId || ''), name: w?.meta?.name || '', file: nameHit };
    } catch { /* ignore */ }
  }
  return null;
}
function attachEntitiesToProject(dest, mapMeta) {
  try {
    if (fs.existsSync(path.join(dest, 'map', 'entities.json'))) return;
    const got = readEditorWorldEntities(mapMeta.mapId, mapMeta.displayName || mapMeta.name);
    if (!got) return;
    const n = writeEntitiesFile(dest, got.entities, { mapId: got.mapId || mapMeta.mapId, source: 'dao3编辑器世界存档 ' + path.basename(got.file) });
    mapMeta.entitiesCount = n;
    mapMeta.entitiesSource = got.file;
  } catch { /* 没有就留空，不影响导入 */ }
}

/* --------------------- 内核运行（dao3 GameRuntime）世界数据 --------------------- */
// 老攸编辑器存档（worlds/<id>.json.gz）里除了体素还有整份 meta：scripts / entities（含碰撞、bounds、damage）/
// player / worldSettings / terrain / uiTree / ambientSound / zones / products。这里整份拿回来当内核世界 meta，
// 只把资源地址改写到本项目的 /api/projects/<pid>/asset/... 下，让 GameRuntime 原样跑脚本、玩家、背景音乐。
const KERNEL_DEFAULT_TERRAIN = { skyTop: '#43688f', skyBottom: '#e4ddd0', fogDensity: 0.006, sunIntensity: 2.4, ambient: 0.22, hemi: 0.65, shadows: true, grid: true, glow: 0.9, dayNight: 0.35, exposure: 1.12, weather: 'clear', weatherLevels: { rain: 0, snow: 0, thunder: 0, cloud: 0, wind: 0 }, weatherCycleSeconds: 60 };
const _kernelWorldCache = new Map(); // file -> { mtimeMs, world }
const _kernelFileIndex = new Map(); // mapId -> file

function _kernelWorldDirs() { return EDITOR_WORLD_DIRS.filter((d) => fs.existsSync(d)); }

function _loadEditorWorldFile(file) {
  let st;
  try { st = fs.statSync(file); } catch { return null; }
  const hit = _kernelWorldCache.get(file);
  if (hit && hit.mtimeMs === st.mtimeMs) return hit.world;
  try {
    const w = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
    _kernelWorldCache.clear(); // 只留最近一张，避免多张 256³ 世界常驻内存
    _kernelWorldCache.set(file, { mtimeMs: st.mtimeMs, world: w });
    return w;
  } catch { return null; }
}

/** 找到与这张图对应的老攸编辑器世界存档（mapImported 时已把路径写进 map/kernel-source.json） */
function findKernelWorldFile(project, mapMeta) {
  const srcFile = path.join(project.path, 'map', 'kernel-source.json');
  try {
    const s = JSON.parse(fs.readFileSync(srcFile, 'utf8'));
    if (s && s.file && fs.existsSync(s.file)) return s.file;
  } catch { /* 还没记录 */ }
  const wantId = String(mapMeta.mapId || '').trim();
  const wantName = String(mapMeta.displayName || mapMeta.name || '').trim();
  if (wantId && _kernelFileIndex.has(wantId)) {
    const f = _kernelFileIndex.get(wantId);
    if (fs.existsSync(f)) return f;
  }
  let nameHit = null;
  for (const dir of _kernelWorldDirs()) {
    let files = [];
    try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.json.gz')); } catch { continue; }
    for (const f of files) {
      const full = path.join(dir, f);
      let txt;
      try { txt = zlib.gunzipSync(fs.readFileSync(full)).toString('utf8'); } catch { continue; }
      const mid = (txt.match(/"mapId"\s*:\s*"?(\d+)"?/) || [])[1] || '';
      if (!mid) continue;
      _kernelFileIndex.set(mid, full);
      if (wantId && mid === wantId) {
        try { fs.writeFileSync(srcFile, JSON.stringify({ file: full, mapId: mid, savedAt: Date.now() })); } catch { /* ignore */ }
        return full;
      }
      if (!nameHit && wantName) {
        const nm = (txt.match(/"meta"\s*:\s*\{\s*"name"\s*:\s*"([^"]*)"/) || [])[1] || '';
        if (nm === wantName) nameHit = full;
      }
    }
  }
  if (nameHit) {
    try { fs.writeFileSync(srcFile, JSON.stringify({ file: nameHit, mapId: wantId, savedAt: Date.now() })); } catch { /* ignore */ }
    return nameHit;
  }
  return null;
}

/** 内核 meta 的资源地址改写：跟着本项目的资产目录走（不依赖老攸编辑器自己的服务器） */
function _slimKernelMeta(meta, project) {
  const pid = project.id;
  const out = JSON.parse(JSON.stringify(meta || {}));
  out.audioRoot = `/api/projects/${pid}/asset/public/audios/`;
  out.pictureRoot = `/api/projects/${pid}/kernel-pic/`;
  out.assetRoot = `/api/projects/${pid}/asset/public/models/`;
  const listDir = (rel) => { try { return fs.readdirSync(path.join(project.path, rel)).filter((f) => !f.startsWith('.')); } catch { return []; } };
  const audios = listDir('public/audios');
  out.audioNames = [...new Set([...(out.audioNames || []), ...audios])];
  const pn = new Set(out.pictureNames || []);
  for (const f of listDir('public/images')) { pn.add(f); pn.add('picture/' + f); }
  out.pictureNames = [...pn];
  const modDir = path.join(project.path, 'public', 'models');
  let mods = [];
  try { mods = fs.readdirSync(modDir).filter((f) => !f.startsWith('.') && fs.statSync(path.join(modDir, f)).isDirectory()); } catch { /* ignore */ }
  out.meshNames = [...new Set([...(out.meshNames || []), ...mods])];
  const uiTree = readJsonRel(project.path, 'config/uiTree.json', null);
  if (uiTree && Object.keys(uiTree).length) out.uiTree = uiTree;
  if (!out.terrain) out.terrain = KERNEL_DEFAULT_TERRAIN;
  if (!out.worldSettings) out.worldSettings = {};
  if (!out.player) out.player = readJsonRel(project.path, 'config/player.json', {}) || {};
  if (!out.ambientSound) out.ambientSound = readJsonRel(project.path, 'config/ambientSound.json', {}) || {};
  if (!out.gameRules) out.gameRules = { doDaylightCycle: true, doWeatherCycle: true, keepInventory: true, doMobSpawning: true, doImmediateRespawn: true };
  return out;
}

/** 兜底：项目里没有对应编辑器世界存档时，从导出包文件拼出一份能跑的 meta（脚本 / 实体 / 玩家 / 界面 / 声音） */
function _synthKernelMeta(project, mapMeta) {
  const pid = project.id;
  const scripts = [];
  const used = new Map();
  const walk = (dir, rel) => {
    let items = [];
    try { items = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN')); } catch { return; }
    for (const it of items) {
      const full = path.join(dir, it.name);
      if (it.isDirectory()) { walk(full, rel ? rel + '/' + it.name : it.name); continue; }
      if (!it.name.toLowerCase().endsWith('.js')) continue;
      let base = it.name.replace(/\.js$/i, '');
      if (used.has(base)) { used.set(base, used.get(base) + 1); base = base + '-' + (used.get(base) + 1); } else used.set(base, 1);
      try { scripts.push({ name: base + '.js', code: fs.readFileSync(full, 'utf8') }); } catch { /* ignore */ }
    }
  };
  // 先 server 再 client / other（服务端脚本里的全局设定先执行）
  for (const sub of ['server', 'client', 'other']) walk(path.join(project.path, 'assets', 'scripts', sub), sub);
  const entDoc = readJsonRel(project.path, 'map/entities.json', null);
  const entities = (entDoc && Array.isArray(entDoc.entities) ? entDoc.entities : []).map((e) => ({
    id: e.id, name: e.name || e.id, mesh: e.mesh, meshName: e.mesh, meshId: e.meshId,
    position: e.position, orientation: e.orientation || [0, 0, 0, 1], scale: e.scale || [1, 1, 1],
    bounds: e.bounds || [1, 1, 1], collision: false, fixed: false, gravity: false,
    meshInvisible: !!e.meshInvisible, tags: e.tags || [],
  }));
  const meta = {
    name: mapMeta.displayName || mapMeta.name || '未命名地图',
    terrain: KERNEL_DEFAULT_TERRAIN,
    scripts, entities, groups: [],
    player: Object.assign({ _units: 'tick', name: '玩家', cameraMode: 'follow' }, readJsonRel(project.path, 'config/player.json', {}) || {}),
    worldSettings: {},
    ambientSound: readJsonRel(project.path, 'config/ambientSound.json', {}) || {},
    uiTree: readJsonRel(project.path, 'config/uiTree.json', null) || {},
    zones: [], gameRules: { doDaylightCycle: true, doWeatherCycle: true, keepInventory: true, doMobSpawning: true, doImmediateRespawn: true },
    mapId: mapMeta.mapId || '',
  };
  return _slimKernelMeta(meta, project);
}

function buildKernelWorld(project) {
  const mapMeta = readJsonRel(project.path, 'map/meta.json', {}) || {};
  // 体素：用项目当前自己的 map/voxel-sparse.gz（在编辑器里改过的方块也会跟着跑）
  let payload = null;
  const vf = path.join(project.path, 'map', 'voxel-sparse.gz');
  if (fs.existsSync(vf)) {
    try {
      const p = JSON.parse(zlib.gunzipSync(fs.readFileSync(vf)).toString('utf8'));
      payload = { shape: p.shape, dir: p.dir || [1, 1, 1], indices: p.indices, data: p.data, rot: p.rot || null };
    } catch { payload = null; }
  }
  const wfile = findKernelWorldFile(project, mapMeta);
  if (wfile) {
    const w = _loadEditorWorldFile(wfile);
    if (w && w.meta) {
      if (!payload) payload = { shape: w.shape, dir: w.dir || [1, 1, 1], indices: w.indices, data: w.data, rot: w.rot || null };
      return { ...payload, meta: _slimKernelMeta(w.meta, project), kernelSource: path.basename(wfile) };
    }
  }
  return { ...(payload || { shape: mapMeta.shape || [64, 64, 64], indices: [], data: [], rot: null }), meta: _synthKernelMeta(project, mapMeta), kernelSource: 'project-files' };
}

/* 整包输出缓存：按体素 / meta / 内核源文件 mtime 命中，避免每次进玩法都重解 20MB 世界 */
const _kwOutCache = new Map(); // projectId -> { key, data }
function _kernelWorldKey(project) {
  const st = (full) => { try { const x = fs.statSync(full); return x.mtimeMs + ':' + x.size; } catch { return '-'; } };
  const mapMeta = readJsonRel(project.path, 'map/meta.json', {}) || {};
  let wf = '';
  try { wf = findKernelWorldFile(project, mapMeta) || ''; } catch { wf = ''; }
  return [
    st(path.join(project.path, 'map', 'voxel-sparse.gz')),
    st(path.join(project.path, 'map', 'meta.json')),
    st(path.join(project.path, 'map', 'entities.json')),
    st(path.join(project.path, 'config', 'uiTree.json')),
    st(path.join(project.path, 'config', 'player.json')),
    st(path.join(project.path, 'config', 'ambientSound.json')),
    wf ? st(wf) : '-',
  ].join('|');
}
function buildKernelWorldCached(project) {
  const key = _kernelWorldKey(project);
  const hit = _kwOutCache.get(project.id);
  if (hit && hit.key === key) return hit.data;
  const data = buildKernelWorld(project);
  _kwOutCache.set(project.id, { key, data });
  if (_kwOutCache.size > 6) _kwOutCache.delete(_kwOutCache.keys().next().value);
  return data;
}

function readRawBody(req, limit = 128 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('请求体过大')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/* --------------------------------- 命令解析 --------------------------------- */

let cachedBoxplay = null;
function bundledJsRuntime() {
  // 客户端（Electron）里 execPath 就是 Box3 Studio 主程序，childEnv 带 ELECTRON_RUN_AS_NODE=1 即内置 Node；开发模式就是 node 本身
  return process.execPath;
}
function findBoxplay() {
  if (cachedBoxplay) return cachedBoxplay;
  // 优先用客户端内嵌的 BoxPlay CLI（vendor/boxplay/boxplay.cjs），免装即用
  if (fs.existsSync(BUNDLED_BOXPLAY)) {
    cachedBoxplay = { cmd: bundledJsRuntime(), pre: [BUNDLED_BOXPLAY], embedded: true };
    return cachedBoxplay;
  }
  const cands = [];
  if (process.env.BOXPLAY_BIN) cands.push(process.env.BOXPLAY_BIN);
  const bpNames = IS_WIN ? ['boxplay.cmd', 'boxplay.exe', 'boxplay'] : ['boxplay'];
  for (const d of (process.env.PATH || '').split(path.delimiter)) {
    if (d) for (const nm of bpNames) cands.push(path.join(d, nm));
  }
  if (IS_WIN) cands.push(path.join(HOME, 'AppData', 'Roaming', 'npm', 'boxplay.cmd'));
  cands.push('/opt/homebrew/bin/boxplay', '/usr/local/bin/boxplay', path.join(HOME, '.boxplay', 'bin', 'boxplay'));
  try {
    const base = path.join(HOME, 'Library/Application Support/Doubao/sandbox_runtime/bases');
    for (const b of fs.readdirSync(base)) {
      cands.push(path.join(base, b, 'bin', 'boxplay'));
      cands.push(path.join(base, b, 'lib/node_modules/boxplay-cli/boxplay.cjs'));
    }
  } catch { /* 没有 Doubao 运行时 */ }
  for (const c of cands) {
    try {
      if (!fs.existsSync(c)) continue;
      const real = fs.realpathSync(c);
      if (real.endsWith('.cjs')) { cachedBoxplay = { cmd: NODE_BIN, pre: [real] }; return cachedBoxplay; }
      cachedBoxplay = { cmd: real, pre: [] };
      return cachedBoxplay;
    } catch { /* 下一个 */ }
  }
  cachedBoxplay = { cmd: 'boxplay', pre: [] };
  return cachedBoxplay;
}
let _nodeShimDir = '';
function nodeShimDir() {
  if (_nodeShimDir) return _nodeShimDir;
  try {
    const dir = path.join(CONFIG_DIR, 'bin');
    fs.mkdirSync(dir, { recursive: true });
    const exe = process.execPath;
    if (IS_WIN) {
      const f = path.join(dir, 'node.cmd');
      const body = `@echo off\r\n"${exe}" %*\r\n`;
      let old = ''; try { old = fs.readFileSync(f, 'utf8'); } catch { /* 新建 */ }
      if (old !== body) fs.writeFileSync(f, body);
    } else if (process.versions.electron) {
      const f = path.join(dir, 'node');
      const body = `#!/bin/sh\nexec "${exe}" "$@"\n`;
      let old = ''; try { old = fs.readFileSync(f, 'utf8'); } catch { /* 新建 */ }
      if (old !== body) { fs.writeFileSync(f, body); fs.chmodSync(f, 0o755); }
    }
    _nodeShimDir = dir;
  } catch { _nodeShimDir = ''; }
  return _nodeShimDir;
}
function childEnv() {
  const bp = findBoxplay();
  const shim = nodeShimDir();
  const extra = [shim, path.dirname(bp.cmd), ...(IS_WIN ? [] : ['/opt/homebrew/bin', '/usr/local/bin'])].filter(Boolean);
  const PATH = [...extra, process.env.PATH || ''].join(path.delimiter);
  // ELECTRON_RUN_AS_NODE：打包后的客户端里用 Electron 可执行文件当 Node 跑内嵌的 boxplay.cjs / 内嵌 npm / node 垫片
  return { ...process.env, PATH, ELECTRON_RUN_AS_NODE: '1' };
}
/** npm 命令：优先用内嵌的 vendor/npm（免装 Node/npm），退回系统 npm */
function npmInvoke(args = []) {
  if (fs.existsSync(BUNDLED_NPM_CLI)) return { cmd: bundledJsRuntime(), args: [BUNDLED_NPM_CLI, ...args], shell: false, embedded: true };
  return { cmd: SYS_NPM_BIN, args: [...args], shell: IS_WIN && /\.(cmd|bat)$/i.test(SYS_NPM_BIN), embedded: false };
}
function npmStep(label, args, cwd, extra = {}) {
  const n = npmInvoke(args);
  return { label, cmd: n.cmd, args: n.args, cwd, shell: n.shell, ...extra };
}

/* ---------------------------------- 任务队列 --------------------------------- */

const jobs = new Map();
let jobSeq = 0;

/**
 * steps: [{ label, cmd, args, cwd, stopOnError, parseUrlOnly }]
 */
function startJob(projectId, action, steps) {
  const id = 'j' + (++jobSeq) + '-' + Date.now().toString(36);
  const job = {
    id, projectId, action, status: 'running', code: null, url: null,
    lines: [], startedAt: Date.now(), endedAt: null, steps: steps.map((s) => s.label || ''),
    stepIndex: 0, proc: null, stopped: false,
  };
  jobs.set(id, job);
  pushEvent('job', `任务开始：${action}`, { projectId, jobId: id });
  if (jobs.size > 60) {
    for (const [k, j] of jobs) { if (j.status !== 'running' && jobs.size > 40) jobs.delete(k); }
  }
  const push = (text) => {
    for (const line of String(text).split(/\r?\n/)) {
      if (!line.length) continue;
      job.lines.push(line);
      if (job.lines.length > 4000) job.lines.splice(0, job.lines.length - 4000);
      const m = line.match(/"url"\s*:\s*"(https?:\/\/[^"]+)"/);
      if (m) {
        job.url = m[1];
        try { devProxyUpstream = Number(new URL(job.url).port) || 0; } catch { /* ignore */ }
      }
    }
  };
  const runStep = (idx) => {
    if (idx >= steps.length) {
      job.status = 'done'; job.code = 0; job.endedAt = Date.now(); return;
    }
    job.stepIndex = idx;
    const step = steps[idx];
    push(`$ ${[step.cmd, ...(step.args || [])].map((a) => (/[\s"']/.test(a) ? JSON.stringify(a) : a)).join(' ')}`);
    let proc;
    try {
      proc = spawn(step.cmd, step.args || [], { cwd: step.cwd || ROOT, env: childEnv(), shell: step.shell !== undefined ? step.shell : (IS_WIN && /\.(cmd|bat)$/i.test(step.cmd)) });
    } catch (e) {
      push('启动失败: ' + e.message); job.status = 'error'; job.code = -1; job.endedAt = Date.now(); return;
    }
    job.proc = proc;
    proc.stdout.on('data', (d) => push(d.toString()));
    proc.stderr.on('data', (d) => push(d.toString()));
    proc.on('error', (e) => { push('命令错误: ' + e.message); job.status = 'error'; job.code = -1; job.endedAt = Date.now(); });
    proc.on('close', (code) => {
      job.proc = null;
      if (job.stopped) { job.status = 'stopped'; job.code = code; job.endedAt = Date.now(); return; }
      if (code !== 0 && step.stopOnError !== false) {
        job.status = 'error'; job.code = code; job.endedAt = Date.now(); return;
      }
      if (step.longRunning) { job.status = 'done'; job.code = code; job.endedAt = Date.now(); return; }
      runStep(idx + 1);
    });
  };
  runStep(0);
  return job;
}
function jobView(job) {
  return {
    id: job.id, projectId: job.projectId, action: job.action, status: job.status, code: job.code,
    url: job.url, lines: job.lines, startedAt: job.startedAt, endedAt: job.endedAt,
    step: job.steps[job.stepIndex] || '', steps: job.steps,
  };
}
function briefCliError(out, fallback) {
  const raw = String(out || '').trim();
  if (!raw) return fallback || '命令失败';
  // 尝试从 BoxPlay 的 JSON 错误里提取 message
  const i = raw.indexOf('{');
  if (i >= 0) {
    try {
      const j = JSON.parse(raw.slice(i));
      const e = j.error || j;
      const msg = (e && (e.message || e.code)) || j.message;
      if (msg) return String(msg).slice(0, 3000);
    } catch { /* ignore */ }
  }
  return raw.slice(-3000);
}
function boxplayArgs(args) {
  const bp = findBoxplay();
  return { cmd: bp.cmd, args: [...bp.pre, ...args] };
}
let _boxplayVersion = null;
function boxplayVersion() {
  if (_boxplayVersion !== null) return _boxplayVersion;
  _boxplayVersion = '';
  try {
    const s = boxplayArgs(['--version']);
    const r = spawnSync(s.cmd, s.args, { env: childEnv(), timeout: 8000, encoding: 'utf8' });
    const v = String(r.stdout || '').trim().split(/\s+/).pop() || '';
    if (/^\d+\.\d+\.\d+/.test(v)) _boxplayVersion = v;
  } catch { /* ignore */ }
  return _boxplayVersion;
}
/** 查询 BoxPlay 账号状态（boxplay status → JSON） */
function boxplayStatus() {
  return new Promise((resolve) => {
    const bp = findBoxplay();
    const base = { embedded: !!bp.embedded, version: boxplayVersion(), site: 'https://dao3.fun', authenticated: false };
    let s;
    try { s = boxplayArgs(['status']); } catch (e) { return resolve({ ...base, error: String(e.message || e) }); }
    execFile(s.cmd, s.args, { env: childEnv(), timeout: 20000, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      let info = null;
      try { info = JSON.parse(String(stdout || '').trim()); } catch { /* ignore */ }
      if (info && info.authenticated) {
        return resolve({
          ...base, authenticated: true, site: info.site || base.site, deviceId: info.deviceId || '',
          expiresAt: info.expiresAt || null, keyStorage: info.keyStorage || '', automation: !!info.automation, projectId: info.projectId || null,
        });
      }
      let message = '';
      if (info && info.error) message = info.error.message || info.error.code || '';
      else if (err) message = String(stderr || err.message || '').trim().split(/\r?\n/).filter(Boolean).pop() || ('退出码 ' + (err.code ?? '?'));
      resolve({ ...base, authenticated: false, error: message || undefined });
    });
  });
}
/* ---------------- 1.8.0：BoxPlay CLI 辅助（同步捕获 / 云端作品索引） ---------------- */
let bpUpdateCache = { at: 0, data: null };
/** 同步执行一次内嵌 CLI（JSON 优先解析），用于体检 / 素材搜索 / 关联 / 导入扫描等短命令 */
function runBoxplayCapture(args, opts = {}) {
  return new Promise((resolve) => {
    let s;
    try { s = boxplayArgs(args); } catch (e) { const m = String((e && e.message) || e); return resolve({ ok: false, code: -1, stdout: '', stderr: m, json: null, error: m, tail: m }); }
    execFile(s.cmd, s.args, {
      cwd: opts.cwd || ROOT,
      env: { ...childEnv(), BOXPLAY_NO_OPEN: '1', BOXPLAY_NO_UPDATE_CHECK: '1', NO_COLOR: '1', FORCE_COLOR: '0' },
      timeout: opts.timeout || 45000, maxBuffer: 16 * 1024 * 1024, windowsHide: true,
    }, (err, stdout, stderr) => {
      const out = String(stdout || ''); const errS = String(stderr || '');
      let json = null;
      try { json = JSON.parse(out.trim()); } catch { /* 非 JSON */ }
      if (!json) {
        const i = out.indexOf('{'); const j = out.lastIndexOf('}');
        if (i >= 0 && j > i) { try { json = JSON.parse(out.slice(i, j + 1)); } catch { /* ignore */ } }
      }
      const code = err ? (typeof err.code === 'number' ? err.code : 1) : 0;
      let error = '';
      if (json && json.error) error = json.error.message || json.error.code || (typeof json.error === 'string' ? json.error : '');
      if (!error && err) error = (errS || err.message || '').trim().split(/\r?\n/).filter(Boolean).pop() || ('退出码 ' + code);
      resolve({ ok: code === 0 && !(json && json.ok === false), code, stdout: out, stderr: errS, json, error: error || undefined, tail: (out || errS).trim().slice(-4000) });
    });
  });
}
function readBoxplayJson(projectDir) {
  try { const j = JSON.parse(fs.readFileSync(path.join(projectDir, 'boxplay.json'), 'utf8')); return j && typeof j === 'object' ? j : {}; } catch { return {}; }
}
function writeBoxplayJson(projectDir, obj) {
  try { fs.writeFileSync(path.join(projectDir, 'boxplay.json'), JSON.stringify(obj, null, 2) + '\n'); return true; } catch { return false; }
}
function cleanWorkId(v) { const s = String(v || '').trim(); return /^[A-Za-z0-9_-]{6,80}$/.test(s) ? s : ''; }
/** 汇总本机已知的云端作品：工程 boxplay.json 的 workId + 发布记录里的 workId */
function boxplayCloudWorks() {
  const cfg = loadConfig();
  const byId = new Map();
  for (const p of cfg.projects) {
    const bj = readBoxplayJson(p.path);
    let wid = cleanWorkId(bj.workId);
    // 神岛地图工程的 boxplayWorkId 记在 map/meta.json 里
    try { const mm = JSON.parse(fs.readFileSync(path.join(p.path, 'map', 'meta.json'), 'utf8')); if (!wid) wid = cleanWorkId(mm && mm.boxplayWorkId); } catch { /* ignore */ }
    if (!wid) continue;
    const md = bj.metadata || {};
    let kind = 'box3';
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(p.path, 'map', 'meta.json'), 'utf8'));
      if (meta && meta.kind === 'godao-map') kind = 'map';
    } catch { /* ignore */ }
    const dl = bj.delivery && typeof bj.delivery === 'object' ? bj.delivery : null;
    byId.set(wid, {
      workId: wid, title: md.title || p.name || path.basename(p.path), description: md.description || '', tags: Array.isArray(md.tags) ? md.tags : [],
      cover: md.cover || null, projectId: hashId(p.path), projectTitle: p.name || path.basename(p.path), projectKind: kind,
      delivery: dl ? { provider: dl.provider || dl.ci || 'ci', branch: dl.branch || '', repo: dl.repo || dl.repository || '' } : null,
      updatedAt: p.lastOpenedAt || p.addedAt || 0, lastPublish: null,
    });
  }
  for (const r of loadPublishes()) {
    const wid = cleanWorkId(r.workId);
    if (!wid) continue;
    const cur = byId.get(wid) || { workId: wid, title: r.title || '', description: r.notes || '', tags: [], cover: null, projectId: null, projectTitle: null, projectKind: r.kind || 'box3', delivery: null, updatedAt: r.at || 0, lastPublish: null };
    const lp = { version: r.version || '', at: r.at || 0, published: !!r.published, playUrl: r.playUrl || '', manageUrl: r.manageUrl || '', dir: r.dir || '' };
    if (!cur.lastPublish || (lp.at || 0) > (cur.lastPublish.at || 0)) cur.lastPublish = lp;
    if (!cur.title && r.title) cur.title = r.title;
    byId.set(wid, cur);
  }
  return [...byId.values()].sort((a, b) => (b.lastPublish?.at || 0) - (a.lastPublish?.at || 0) || (b.updatedAt || 0) - (a.updatedAt || 0));
}

/* ---------------- 1.9.0：应用内更新（检查 / 下载 / 退出安装并重启） ---------------- */
let appUpdateCache = { at: 0, data: null };
let appUpd = { stage: 'idle', version: '', tag: '', assetName: '', total: 0, downloaded: 0, zipPath: '', error: '', startedAt: 0 };
/** 由 Electron 主进程注入的控制通道（仅桌面客户端存在）；浏览器 / node server.mjs 下为 null */
function appCtl() {
  try { const j = JSON.parse(process.env.BOX3_APP_CTL || 'null'); return j && j.port ? j : null; } catch { return null; }
}
function cmpVer(a, b) {
  const pa = String(a || '').replace(/^v/, '').split(/[.+-]/).map((x) => parseInt(x, 10) || 0);
  const pb = String(b || '').replace(/^v/, '').split(/[.+-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < 3; i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d > 0 ? 1 : -1; }
  return 0;
}
/* ---------------- 1.11.0：多源并行更新检测（官网 Pages 清单 / jsDelivr 镜像 / GitHub API / github.com 跳转） ---------------- */
const UPDATE_REPO = 'deepseekv5/box3-studio';
const UPDATE_PAGES_JSON = 'https://deepseekv5.github.io/box3-studio/latest.json';
function normManifest(j) {
  const v = String((j && (j.version || j.tag)) || '').replace(/^v/, '');
  if (!/^\d+\.\d+\.\d+/.test(v)) throw new Error('更新清单格式无效');
  const tag = j.tag || ('v' + v);
  const base = 'https://github.com/' + UPDATE_REPO + '/releases/download/' + encodeURIComponent(tag) + '/';
  const list = Array.isArray(j.assets) ? j.assets : [];
  const names = list.map((a) => (typeof a === 'string' ? a : (a && a.name) || '')).filter(Boolean);
  if (!names.length) names.push('Box3-Studio-' + v + '-macOS.zip', 'Box3-Studio-' + v + '-Windows-x64.zip');
  const assets = names.map((n) => {
    const hit = list.find((a) => a && typeof a === 'object' && a.name === n);
    return { name: n, browser_download_url: base + n, size: (hit && hit.size) || 0 };
  });
  return {
    tag_name: tag, name: j.name || ('Box3 Studio ' + v), body: j.notes || j.body || '', published_at: j.publishedAt || '',
    html_url: j.releaseUrl || ('https://github.com/' + UPDATE_REPO + '/releases/tag/' + encodeURIComponent(tag)), assets,
  };
}
async function fetchManifest(url, ms = 4500) {
  const r = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'Box3-Studio/' + APP_VERSION }, signal: AbortSignal.timeout(ms), cache: 'no-store' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return normManifest(await r.json());
}
async function fetchUpdateViaApi() {
  const r = await fetch('https://api.github.com/repos/' + UPDATE_REPO + '/releases/latest', {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'Box3-Studio/' + APP_VERSION },
    signal: AbortSignal.timeout(4000),
  });
  if (!r.ok) throw new Error('GitHub API HTTP ' + r.status);
  const rel = await r.json();
  if (!rel || !rel.tag_name) throw new Error('GitHub API 响应缺少 tag');
  return rel;
}
async function fetchUpdateViaWeb() {
  const r = await fetch('https://github.com/' + UPDATE_REPO + '/releases/latest', {
    redirect: 'manual', headers: { 'user-agent': 'Box3-Studio/' + APP_VERSION }, signal: AbortSignal.timeout(5500),
  });
  const loc = String(r.headers.get('location') || '');
  const m = loc.match(/\/releases\/tag\/([^/?#]+)/);
  if (!m) throw new Error('未解析到最新版本跳转');
  const tag = decodeURIComponent(m[1]); const v = tag.replace(/^v/, '');
  const base = 'https://github.com/' + UPDATE_REPO + '/releases/download/' + encodeURIComponent(tag) + '/';
  const mk = (suffix) => ({ name: 'Box3-Studio-' + v + suffix, browser_download_url: base + 'Box3-Studio-' + v + suffix, size: 0 });
  return { tag_name: tag, name: '', body: '', published_at: '', html_url: 'https://github.com/' + UPDATE_REPO + '/releases/tag/' + encodeURIComponent(tag), assets: [mk('-macOS.zip'), mk('-Windows-x64.zip')] };
}
async function appUpdateCheck(force) {
  const isElectron = !!appCtl();
  const cached = appUpdateCache.data;
  const maxAge = cached && cached.tag ? 15 * 60 * 1000 : 30 * 1000;
  if (!cached || force || Date.now() - appUpdateCache.at > maxAge) {
    // 四路并发，谁先成功用谁：官网 Pages 清单最快且国内可达；GitHub API 常被限流，仅作后手
    const errs = [];
    const tasks = [
      ['pages', () => fetchManifest(UPDATE_PAGES_JSON + '?t=' + Date.now(), 4500)],
      ['jsdelivr', () => fetchManifest('https://cdn.jsdelivr.net/gh/' + UPDATE_REPO + '@main/docs/latest.json', 4500)],
      ['fastly', () => fetchManifest('https://fastly.jsdelivr.net/gh/' + UPDATE_REPO + '@main/docs/latest.json', 4500)],
      ['api', fetchUpdateViaApi],
      ['web', fetchUpdateViaWeb],
    ];
    let rel = null, source = '';
    await Promise.any(tasks.map(([name, fn]) => Promise.resolve().then(fn).then((r) => {
      if (!r || !r.tag_name) throw new Error('响应缺少版本号');
      if (!rel) { rel = r; source = name; }
      return r;
    }).catch((e) => { errs.push(name + ': ' + ((e && e.message) || e)); throw e; }))).catch(() => {});
    let data;
    if (rel && rel.tag_name) {
      const assets = Array.isArray(rel.assets) ? rel.assets : [];
      const pick = (suffix) => { const a = assets.find((x) => String(x.name || '').endsWith(suffix)); return a ? { name: a.name, url: a.browser_download_url, size: a.size || 0 } : null; };
      const tag = String(rel.tag_name);
      const v = tag.replace(/^v/, '');
      data = {
        current: APP_VERSION, tag, latest: v, updateAvailable: cmpVer(v, APP_VERSION) > 0,
        name: rel.name || '', notes: String(rel.body || '').slice(0, 8000), publishedAt: rel.published_at || '',
        releaseUrl: rel.html_url || '', platform: process.platform === 'win32' ? 'windows' : 'macos',
        isElectron, canInApp: isElectron, source,
        assets: { macos: pick('-macOS.zip'), windows: pick('-Windows-x64.zip') },
        asset: pick(process.platform === 'win32' ? '-Windows-x64.zip' : '-macOS.zip'),
        error: '', checkedAt: Date.now(),
      };
    } else {
      data = { current: APP_VERSION, isElectron, canInApp: isElectron, updateAvailable: false, tag: '', error: errs.slice(0, 3).join('；') || '没有找到 Release', checkedAt: Date.now() };
    }
    appUpdateCache = { at: Date.now(), data };
  }
  return appUpdateCache.data;
}
function appUpdateState() {
  const total = appUpd.total, dl = appUpd.downloaded;
  return {
    stage: appUpd.stage, version: appUpd.version, tag: appUpd.tag, assetName: appUpd.assetName,
    total, downloaded: dl, percent: total ? Math.min(100, Math.round((dl / total) * 100)) : 0,
    error: appUpd.error, elapsedMs: appUpd.startedAt ? Date.now() - appUpd.startedAt : 0, isElectron: !!appCtl(),
  };
}
async function appUpdateDownload() {
  const info = await appUpdateCheck(false);
  if (!info.updateAvailable || !info.asset) throw new Error(info.error || '当前没有可用的新版本');
  const asset = info.asset;
  if (!/^https:\/\/(github\.com\/deepseekv5\/box3-studio\/releases\/download\/|objects\.githubusercontent\.com\/)/.test(asset.url)) throw new Error('更新地址不在受信任的 GitHub Releases 域名下');
  if (appUpd.stage === 'downloading') return appUpdateState();
  const dir = path.join(CONFIG_DIR, 'updates', String(info.tag || 'latest').replace(/[^\w.-]/g, ''));
  fs.mkdirSync(dir, { recursive: true });
  const zipPath = path.join(dir, String(asset.name || 'update.zip').replace(/[^\w.-]/g, '_'));
  appUpd = { stage: 'downloading', version: info.latest, tag: info.tag, assetName: asset.name, total: asset.size || 0, downloaded: 0, zipPath, error: '', startedAt: Date.now() };
  try {
    const st = fs.statSync(zipPath);
    if (st.size > 100 * 1024 && (!asset.size || st.size === asset.size)) {
      appUpd.downloaded = st.size; if (!appUpd.total) appUpd.total = st.size; appUpd.stage = 'downloaded';
      return appUpdateState();
    }
  } catch { /* 需要重新下载 */ }
  (async () => {
    const part = zipPath + '.part';
    let fstream = null;
    try {
      const res = await fetch(asset.url, { headers: { 'user-agent': 'Box3-Studio/' + APP_VERSION }, redirect: 'follow' });
      if (!res.ok || !res.body) throw new Error('HTTP ' + res.status);
      const len = Number(res.headers.get('content-length') || 0);
      if (len) appUpd.total = len;
      fstream = fs.createWriteStream(part);
      const reader = res.body.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!fstream.write(Buffer.from(value))) await new Promise((r) => fstream.once('drain', r));
          appUpd.downloaded += value.byteLength;
        }
        await new Promise((resolve, reject) => fstream.end((err) => (err ? reject(err) : resolve())));
      } catch (e) { try { fstream.destroy(); } catch { /* ignore */ } throw e; }
      fs.renameSync(part, zipPath);
      appUpd.stage = 'downloaded';
    } catch (e) {
      appUpd.stage = 'error'; appUpd.error = '下载更新失败：' + ((e && e.message) || e);
      try { fs.unlinkSync(part); } catch { /* ignore */ }
    }
  })();
  return appUpdateState();
}
async function appUpdateInstall() {
  const ctl = appCtl();
  if (!ctl) throw new Error('当前不是桌面客户端（浏览器 / 开发模式），请前往 GitHub Releases 下载安装包');
  if (appUpd.stage !== 'downloaded' || !appUpd.zipPath || !fs.existsSync(appUpd.zipPath)) throw new Error('更新包还没有下载完成');
  const r = await fetch('http://127.0.0.1:' + ctl.port + '/relaunch', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-ctl-token': ctl.token || '' },
    body: JSON.stringify({ zipPath: appUpd.zipPath, version: appUpd.version }),
    signal: AbortSignal.timeout(10000),
  });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j || !j.ok) throw new Error((j && j.error) || ('安装启动失败 HTTP ' + r.status));
  return { ok: true, message: j.message || '正在退出并安装更新…' };
}

/** 发起 BoxPlay 设备授权登录（BOXPLAY_NO_OPEN=1：不在外部浏览器打开，URL 交给客户端内嵌窗口） */
let bpLoginState = null;
function boxplayLoginStart() {
  if (bpLoginState && bpLoginState.status === 'pending' && bpLoginState.proc) return bpLoginState;
  const st = { status: 'pending', url: '', code: '', message: '', startedAt: Date.now(), proc: null };
  let s;
  try { s = boxplayArgs(['login']); } catch (e) { st.status = 'error'; st.message = String(e.message || e); bpLoginState = st; return st; }
  let proc;
  try {
    proc = spawn(s.cmd, s.args, { env: { ...childEnv(), BOXPLAY_NO_OPEN: '1' }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  } catch (e) { st.status = 'error'; st.message = '无法启动 boxplay login：' + (e.message || e); bpLoginState = st; return st; }
  st.proc = proc;
  let buf = '';
  const onData = (chunk) => {
    buf += chunk.toString('utf8');
    const lines = buf.split(/\r?\n/); buf = lines.pop() || '';
    for (const raw of lines) {
      const t = raw.trim(); if (!t) continue;
      const mu = t.match(/https?:\/\/[^\s"'<>）)]+/);
      if (mu && !st.url) st.url = mu[0].replace(/[，。,]+$/, '');
      if (!st.code && /验证码|code/i.test(t)) { const mc = t.match(/(\d{6})/); if (mc) st.code = mc[1]; }
      st.message = t.slice(0, 400);
    }
  };
  proc.stdout.on('data', onData); proc.stderr.on('data', onData);
  proc.on('error', (e) => { st.status = 'error'; st.message = String(e.message || e); st.proc = null; });
  proc.on('exit', (code) => {
    st.proc = null;
    if (st.status === 'pending') {
      st.status = code === 0 ? 'done' : 'error';
      if (code !== 0 && (!st.message || /等待/.test(st.message))) st.message = '授权未完成（退出码 ' + code + '）';
    }
    setTimeout(() => { if (bpLoginState === st) bpLoginState = null; }, 90000);
  });
  bpLoginState = st;
  return st;
}
function boxplayLoginView(st) {
  if (!st) return { status: 'idle', url: '', code: '', message: '' };
  return { status: st.status, url: st.url, code: st.code, message: st.message, startedAt: st.startedAt };
}

/* -------------------- 发布到 BoxPlay（内嵌 CLI upload → dao3.fun 工作） -------------------- */
const BOXPLAY_PUBLISH_DIR = path.join(CONFIG_DIR, 'boxplay-builds');
const bpPubs = new Map();

function bpPubView(st) {
  return {
    id: st.id, projectId: st.projectId, kind: st.kind, title: st.title, version: st.version, notes: st.notes,
    stage: st.stage, message: st.message, lines: st.lines.slice(-90), approvalUrl: st.approvalUrl || '',
    result: st.result || null, error: st.error || null, startedAt: st.startedAt, endedAt: st.endedAt || null,
  };
}

function mapMetaOf(project) { return readJsonRel(project.path, 'map/meta.json', {}) || {}; }

// BoxPlay 产物包只收白名单类型：.lut（调色）与 .part（粒子贴图）官方不收，静态发布时跳过
const BOXPLAY_PUBLIC_SKIP_DIRS = new Set(['lut', 'snow']);
const BOXPLAY_PUBLIC_SKIP_EXT = /\.(lut|part)$/i;
function copyPublicForBoxplay(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (e.name.startsWith('.')) continue;
    if (BOXPLAY_PUBLIC_SKIP_DIRS.has(e.name)) continue;
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) copyPublicForBoxplay(s, d);
    else if (e.isFile()) { if (BOXPLAY_PUBLIC_SKIP_EXT.test(e.name)) continue; fs.copyFileSync(s, d); }
  }
}

function copyDirInto(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) copyDirInto(s, d);
    else if (e.isFile()) fs.copyFileSync(s, d);
  }
}

/**
 * 把「神岛地图导出」工程打成纯静态、可直接在浏览器 / BoxPlay 里跑的包：
 *   dist/index.html + play-boot.js + kernel/** + data/kernel-world.json + data/public/**
 * （内核的 three 导入是相对路径，只有 play 入口与 /api 资源地址需要改写）
 */
function buildMapPlayBundle(project, outDir, title) {
  const pub = path.join(ROOT, 'public');
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  copyDirInto(path.join(pub, 'kernel'), path.join(outDir, 'kernel'));
  // editor.css 里的绝对 /img/ 改成相对 ../img/，BoxPlay 静态检查要求路径相对可达
  try {
    const ecss = path.join(outDir, 'kernel', 'css', 'editor.css');
    if (fs.existsSync(ecss)) fs.writeFileSync(ecss, fs.readFileSync(ecss, 'utf8').replace(/url\((['"]?)\/img\//g, 'url($1../img/'));
  } catch { /* ignore */ }
  fs.mkdirSync(path.join(outDir, 'play'), { recursive: true });
  fs.copyFileSync(path.join(pub, 'play', 'play.css'), path.join(outDir, 'play', 'play.css'));

  const wd = buildKernelWorld(project);
  if (wd && wd.meta) {
    wd.meta.audioRoot = './data/public/audios/';
    wd.meta.pictureRoot = './data/public/images/';
    wd.meta.assetRoot = './data/public/models/';
    if (wd.meta.player && typeof wd.meta.player === 'object') { try { delete wd.meta.player.colorLUT; } catch { /* ignore */ } }
  }
  fs.mkdirSync(path.join(outDir, 'data'), { recursive: true });
  fs.writeFileSync(path.join(outDir, 'data', 'kernel-world.json'), JSON.stringify(wd));

  const pubSrc = path.join(project.path, 'public');
  if (fs.existsSync(pubSrc)) copyPublicForBoxplay(pubSrc, path.join(outDir, 'data', 'public'));
  // 内核拼图片地址时会带 picture/ 前缀；服务端靠 kernel-pic 路由取 basename，静态包要真的有一份 picture/ 目录
  const imgDir = path.join(outDir, 'data', 'public', 'images');
  if (fs.existsSync(imgDir)) {
    const picDir = path.join(imgDir, 'picture');
    if (!fs.existsSync(picDir)) {
      try {
        fs.mkdirSync(picDir, { recursive: true });
        for (const e of fs.readdirSync(imgDir, { withFileTypes: true })) {
          if (e.isFile()) { try { fs.linkSync(path.join(imgDir, e.name), path.join(picDir, e.name)); } catch { try { fs.copyFileSync(path.join(imgDir, e.name), path.join(picDir, e.name)); } catch { /* skip */ } } }
        }
      } catch { /* ignore */ }
    }
  }

  const safeTitle = String(title || '地图').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
  let html = fs.readFileSync(path.join(pub, 'play', 'index.html'), 'utf8');
  html = html
    .replace('href="/kernel/', 'href="./kernel/')
    .replace('href="/play/', 'href="./play/')
    .replace('"three":"/kernel/vendor/three/three.module.js"', '"three":"./kernel/vendor/three/three.module.js"')
    .replace('<script type="module" src="/play/play-boot.js"></script>', '<script type="module" src="./play-boot.js"></script>')
    .replace('<title>Box3 Studio · 运行</title>', `<title>${safeTitle} · BoxPlay</title>`)
    .replace('<body class="play-page">', '<body class="play-page bp-static" data-boxplay-static="1">');
  if (!html.includes('bp-static-style')) html = html.replace('</head>', '<style id="bp-static-style">#gameStop{display:none!important}</style>\n</head>');
  fs.writeFileSync(path.join(outDir, 'index.html'), html);

  let boot = fs.readFileSync(path.join(pub, 'play', 'play-boot.js'), 'utf8');
  boot = boot
    .replace(/from ['"]\/kernel\//g, "from './kernel/")
    .replace("atlas.load('/kernel/data')", "atlas.load('./kernel/data')")
    .replace(/`\/api\/projects\/\$\{pid\}\/asset\/public\/models\//g, '`./data/public/models/')
    .replace(/`\/api\/projects\/\$\{pid\}\/kernel-world`/g, '`./data/kernel-world.json`')
    .replace(/`\/api\/projects\/\$\{pid\}\/asset\/public\/audios\/`/g, '`./data/public/audios/`')
    .replace("if (!pid) throw new Error('缺少项目 id（?pid=）');", '/* BoxPlay 静态包：无 pid */')
    .replace("const back = document.createElement('button'); back.textContent = '返回编辑器'; back.onclick = () => exitPlay();",
      "const back = document.createElement('button'); back.textContent = '重新载入'; back.onclick = () => location.reload();");
  fs.writeFileSync(path.join(outDir, 'play-boot.js'), boot);
  return outDir;
}

/** boxplay upload 的最终结果 JSON 打在 stdout（取最后一个能解析的完整 JSON 对象） */
function parseBpUploadResult(stdout) {
  const txt = String(stdout || '');
  for (let i = txt.lastIndexOf('{'); i >= 0; i = txt.lastIndexOf('{', i - 1)) {
    try { const j = JSON.parse(txt.slice(i)); if (j && typeof j === 'object') return j; } catch { /* 往前找 */ }
    if (i === 0) break;
  }
  return null;
}

function startBoxplayPublish(project, opts) {
  const sum = projectSummary(project);
  const notes = String(opts.notes || '').slice(0, 600);
  const version = String(opts.version || '').trim().slice(0, 24);
  const wantPublic = !!opts.publish;
  const now = Date.now();
  const st = {
    id: 'bp-' + now.toString(36) + '-' + crypto.randomBytes(2).toString('hex'),
    projectId: project.id, kind: sum.kind, title: sum.title, version, notes,
    stage: 'prepare', message: '正在准备上传…', lines: [], approvalUrl: '', result: null, error: null,
    startedAt: now, endedAt: null, proc: null, cancelled: false,
  };
  bpPubs.set(st.id, st);
  // 只保留最近 20 条任务状态
  if (bpPubs.size > 20) { for (const k of bpPubs.keys()) { if (bpPubs.size <= 20) break; if (k !== st.id) bpPubs.delete(k); } }

  const pushLine = (t) => {
    const s = String(t || '').replace(/\x1b\[[0-9;]*[A-Za-z]/g, '').trim();
    if (!s) return;
    st.lines.push(s.slice(0, 700));
    if (st.lines.length > 240) st.lines.splice(0, st.lines.length - 240);
    st.message = s.slice(0, 240);
    const mu = s.match(/https?:\/\/[^\s"'<>）)]+/);
    if (mu) {
      const u = mu[0].replace(/[，。,.;)]+$/, '');
      if (/[#?&]upload=/i.test(u) && !st.approvalUrl) {
        st.approvalUrl = u;
        st.stage = 'confirm';
        st.message = '请在浏览器里确认这次上传（确认页已打开）';
      }
    }
  };
  const fail = (msg) => { st.stage = 'error'; st.error = String(msg || '上传失败').slice(0, 2000); st.endedAt = Date.now(); st.proc = null; };

  const defNotes = notes || ('Box3 Studio 发布' + (version ? ' v' + version : ''));
  let cwd, args;
  try {
    if (sum.kind === 'map') {
      st.stage = 'prepare'; st.message = '正在打包地图静态运行包（内核 + 体素 + 模型 + 音乐 + 界面）…';
      const outDir = path.join(BOXPLAY_PUBLISH_DIR, project.id);
      buildMapPlayBundle(project, path.join(outDir, 'dist'), sum.title);
      const mm = mapMetaOf(project) || {};
      const bpFile = path.join(outDir, 'boxplay.json');
      let bpj = {};
      try { bpj = JSON.parse(fs.readFileSync(bpFile, 'utf8')) || {}; } catch { /* 新建 */ }
      bpj.schemaVersion = 1;
      bpj.outputDir = 'dist';
      bpj.metadata = Object.assign({}, bpj.metadata || {}, {
        title: sum.title,
        description: notes || (bpj.metadata && bpj.metadata.description) || (sum.title + ' · 用 Box3 Studio 制作的神岛地图'),
        tags: ['神岛地图', 'Box3', '体素'],
      });
      if (mm.boxplayWorkId && !bpj.workId) bpj.workId = mm.boxplayWorkId;
      fs.writeFileSync(bpFile, JSON.stringify(bpj, null, 2));
      cwd = outDir;
      args = ['upload', 'dist', '--notes', defNotes];
    } else {
      const distDir = path.join(project.path, 'dist');
      const pkg = readJsonRel(project.path, 'package.json', {}) || {};
      const scripts = pkg.scripts || {};
      if (!fs.existsSync(path.join(project.path, 'node_modules')) && scripts.build) {
        throw new Error('项目还没有安装依赖（node_modules）。先在编辑器里点「安装依赖」，装好再发布。');
      }
      if (scripts.build) {
        st.stage = 'build'; st.message = '正在构建工程（npm run build）…';
        const np = npmInvoke(['run', 'build']);
        const br = spawnSync(np.cmd, np.args, { cwd: project.path, env: childEnv(), timeout: 300000, encoding: 'utf8', shell: np.shell });
        if (br.status !== 0 || !fs.existsSync(path.join(distDir, 'index.html'))) {
          const tail = String((br.stderr || br.stdout || '') + '').trim().split(/\r?\n/).slice(-6).join('\n');
          throw new Error('构建失败（npm run build）：' + (tail || ('退出码 ' + br.status)));
        }
      }
      if (!fs.existsSync(path.join(distDir, 'index.html'))) throw new Error('没有找到可上传的 dist/index.html，请先成功构建一次。');
      cwd = project.path;
      args = ['upload', 'dist', '--notes', defNotes];
    }
    if (wantPublic) args.push('--publish');
  } catch (e) { fail(e && e.message ? e.message : e); return st; }

  let s;
  try { s = boxplayArgs(args); } catch (e) { fail(String(e.message || e)); return st; }
  let proc;
  try {
    proc = spawn(s.cmd, s.args, { cwd, env: { ...childEnv(), BOXPLAY_NO_OPEN: '1', FORCE_COLOR: '0', NO_COLOR: '1' }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  } catch (e) { fail('无法启动内嵌 BoxPlay CLI：' + (e.message || e)); return st; }
  st.proc = proc;
  if (st.stage !== 'confirm') { st.stage = 'upload'; st.message = '正在上传到 BoxPlay（dao3.fun）…'; }

  let outBuf = '';
  const onOut = (chunk) => {
    const txt = chunk.toString('utf8');
    outBuf += txt; if (outBuf.length > 6 * 1024 * 1024) outBuf = outBuf.slice(-3 * 1024 * 1024);
    for (const ln of txt.split(/\r?\n/)) { if (ln.trim()) pushLine(ln); }
  };
  proc.stdout.on('data', onOut);
  proc.stderr.on('data', onOut);
  proc.on('error', (e) => fail('boxplay 进程错误：' + (e.message || e)));
  proc.on('exit', (code) => {
    st.proc = null;
    if (st.cancelled) { st.stage = 'error'; st.error = '已取消上传'; st.endedAt = Date.now(); return; }
    const j = parseBpUploadResult(outBuf);
    if (code !== 0 && !(j && (j.workId || j.playUrl))) {
      const emsg = (j && j.error && (j.error.message || j.error.code || j.error)) || (j && j.message)
        || [...st.lines].reverse().find((l) => /error|失败|错误|Error|exceed|limit|too large/i.test(l))
        || ('boxplay 退出码 ' + code);
      fail(typeof emsg === 'string' ? emsg : JSON.stringify(emsg));
      return;
    }
    const jj = j || {};
    const workId = jj.workId || '';
    st.result = {
      workId,
      manageUrl: jj.manageUrl || (workId ? ('https://dao3.fun/works?plugin=' + workId) : ''),
      playUrl: jj.playUrl || '',
      published: !!jj.published,
      publicationStatus: jj.publicationStatus || '',
      reviewReason: jj.reviewReason || '',
      version: jj.version || version || '1.0.0',
    };
    st.stage = 'done';
    st.message = st.result.published ? '已发布到 BoxPlay'
      : (st.result.publicationStatus === 'pending' ? '已上传到 BoxPlay，等待平台审核通过' : '已上传到 BoxPlay');
    st.endedAt = Date.now();
    try {
      const dir = path.join(PUBLISH_DIR, st.id);
      fs.mkdirSync(dir, { recursive: true });
      const rec = {
        id: st.id, projectId: project.id, title: sum.title, kind: sum.kind, version: st.result.version, notes,
        createdAt: now, finishedAt: st.endedAt, provider: 'boxplay', mode: 'boxplay',
        workId: st.result.workId, manageUrl: st.result.manageUrl, playUrl: st.result.playUrl,
        published: st.result.published, publicationStatus: st.result.publicationStatus, dir,
      };
      try { fs.writeFileSync(path.join(dir, 'publish.json'), JSON.stringify(rec, null, 2)); } catch { /* ignore */ }
      const list = loadPublishes(); list.unshift(rec); savePublishes(list);
      if (sum.kind === 'map' && st.result.workId) {
        try {
          const mf = path.join(project.path, 'map', 'meta.json');
          const mm = JSON.parse(fs.readFileSync(mf, 'utf8'));
          mm.boxplayWorkId = st.result.workId;
          mm.lastPublish = { id: st.id, version: rec.version, at: st.endedAt, workId: st.result.workId, playUrl: st.result.playUrl, published: st.result.published };
          fs.writeFileSync(mf, JSON.stringify(mm, null, 2));
        } catch { /* ignore */ }
      } else if (sum.kind === 'box3' && st.result.workId) {
        try {
          const bf = path.join(project.path, 'boxplay.json');
          const bj = JSON.parse(fs.readFileSync(bf, 'utf8')); bj.workId = st.result.workId; fs.writeFileSync(bf, JSON.stringify(bj, null, 2));
        } catch { /* ignore */ }
      }
    } catch { /* 记录失败不影响上传结果 */ }
  });
  return st;
}

/* ------------------------------- 项目文件操作 ------------------------------- */

function listTree(dir, base, depth = 0, out = []) {
  if (depth > 7) return out;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  entries.sort((a, b) => (Number(b.isDirectory()) - Number(a.isDirectory())) || a.name.localeCompare(b.name, 'zh-Hans-CN'));
  for (const e of entries) {
    if (SKIP_DIRS.has(e.name) || e.name === 'package-lock.json' || e.name.endsWith('.tsbuildinfo')) continue;
    const full = path.join(dir, e.name);
    const rel = path.relative(base, full).split(path.sep).join('/');
    if (e.isDirectory()) {
      const node = { name: e.name, path: rel, dir: true, children: [] };
      listTree(full, base, depth + 1, node.children);
      if (node.children.length) out.push(node);
    } else {
      const ext = path.extname(e.name).toLowerCase();
      const st = fs.statSync(full);
      if (ext === '.gz' || /\.(png|jpe?g|webp|gif|mp3|wav|ogg|glb|gltf|woff2?)$/i.test(e.name)) continue; // 二进制资源不进文件树
      out.push({ name: e.name, path: rel, dir: false, ext, size: st.size, text: TEXT_EXT.has(ext) || e.name.startsWith('.') });
    }
  }
  return out;
}

/**
 * 1.9.0：把 BoxPlay CLI `import .boxproject` 产出的 Box3 场景（src/scene/index.json + maps/<id>/terrain.json）
 * 转成 Studio 可直接搭建的 src/scenes/<id>.scene.json。
 * terrain 格式：{ palette, chunks: [[cx,cy,cz,patternIdx]], patterns: [[x,y,z,sx,sy,sz,(blockIdx<<2)|rot] × N], shape }
 * 每条 7 元组就是一个实心长方体（局部坐标 0..31，chunk 32³）→ 直接映射为 Studio 的 layout.regions。
 */
function syncBox3ImportedScenes(projectPath) {
  const idxFile = path.join(projectPath, 'src', 'scene', 'index.json');
  if (!fs.existsSync(idxFile)) return 0;
  let idx;
  try { idx = JSON.parse(fs.readFileSync(idxFile, 'utf8')); } catch { return 0; }
  const maps = Array.isArray(idx.maps) ? idx.maps : [];
  if (!maps.length) return 0;
  const outDir = path.join(projectPath, 'src', 'scenes');
  let count = 0;
  for (const mm of maps) {
    const id = String((mm && (mm.id || mm.mapId)) || '').replace(/[^\w.-]/g, '');
    if (!id) continue;
    const outFile = path.join(outDir, id + '.scene.json');
    if (fs.existsSync(outFile)) continue;
    const mdir = path.join(projectPath, 'src', 'scene', 'maps', id);
    let terrain, cfg = {};
    try { terrain = JSON.parse(fs.readFileSync(path.join(mdir, 'terrain.json'), 'utf8')); } catch { continue; }
    try { cfg = JSON.parse(fs.readFileSync(path.join(mdir, 'config.json'), 'utf8')) || {}; } catch { /* 可选 */ }
    const palette = Array.isArray(terrain.palette) ? terrain.palette : [];
    const patterns = Array.isArray(terrain.patterns) ? terrain.patterns : [];
    const chunks = Array.isArray(terrain.chunks) ? terrain.chunks : [];
    const regions = [];
    for (const ch of chunks) {
      if (!Array.isArray(ch) || ch.length < 4) continue;
      const cx = Number(ch[0]) | 0, cy = Number(ch[1]) | 0, cz = Number(ch[2]) | 0;
      const pat = patterns[Number(ch[3]) | 0];
      if (!Array.isArray(pat)) continue;
      for (let i = 0; i + 6 < pat.length; i += 7) {
        const x = pat[i], y = pat[i + 1], z = pat[i + 2], sx = pat[i + 3], sy = pat[i + 4], sz = pat[i + 5], v = pat[i + 6] | 0;
        const block = palette[v >> 2];
        if (!block || block === 'air' || sx <= 0 || sy <= 0 || sz <= 0) continue;
        const min = [cx * 32 + x, cy * 32 + y, cz * 32 + z];
        const reg = { min, max: [min[0] + sx - 1, min[1] + sy - 1, min[2] + sz - 1], block };
        const rot = v & 3; if (rot) reg.rotation = rot;
        regions.push(reg);
      }
    }
    if (!regions.length) continue;
    const spawn = Array.isArray(cfg.spawn) && cfg.spawn.length === 3 ? cfg.spawn.map(Number) : null;
    const sceneCfg = { yaw: Number(cfg.yaw) || 0, range: Number(cfg.range) || 0, imported: 'boxproject' };
    if (spawn && spawn.every((n) => Number.isFinite(n))) sceneCfg.spawn = spawn;
    const scene = { id, name: String((mm && mm.name) || id), layout: { regions }, config: sceneCfg, placements: [] };
    try {
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(outFile, JSON.stringify(scene));
      count++;
    } catch { /* 写失败不影响其它地图 */ }
  }
  return count;
}

function scanScenes(projectPath) {
  const dir = path.join(projectPath, 'src', 'scenes');
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.scene.json')) continue;
    try {
      const scene = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      out.push({ file: 'src/scenes/' + f, id: scene.id || f.replace(/\.scene\.json$/, ''), name: scene.name || scene.id || f });
    } catch (e) {
      out.push({ file: 'src/scenes/' + f, id: f.replace(/\.scene\.json$/, ''), name: f, error: 'JSON 解析失败' });
    }
  }
  out.sort((a, b) => a.id.localeCompare(b.id));
  return out;
}

function readVoxaManifest(projPath) {
  try {
    const out = execFileSyncQuiet('unzip', ['-p', projPath, 'manifest.json']);
    return JSON.parse(out);
  } catch { return null; }
}
function execFileSyncQuiet(cmd, args) {
  // 同步读取小文件（unzip -p），失败返回 ''
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 4000 });
  if (r.status !== 0) return '';
  return r.stdout || '';
}

function scanVoxa(projectPath) {
  const dir = path.join(projectPath, 'voxa');
  if (!fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir);
  const names = new Set();
  for (const f of files) {
    if (f.endsWith('.voxaproject')) names.add(f.slice(0, -'.voxaproject'.length));
    if (f.endsWith('.model.json')) names.add(f.slice(0, -'.model.json'.length));
  }
  const out = [];
  for (const name of names) {
    const projFile = path.join(dir, name + '.voxaproject');
    const srcFile = path.join(dir, name + '.model.json');
    const preview = path.join(dir, name + '-preview.png');
    const hasProject = fs.existsSync(projFile);
    const hasSource = fs.existsSync(srcFile);
    let label = name, category = 'prop';
    if (hasSource) {
      try {
        const m = JSON.parse(fs.readFileSync(srcFile, 'utf8'));
        label = m.label || name; category = m.category || 'prop';
      } catch { /* ignore */ }
    } else if (hasProject) {
      const mf = readVoxaManifest(projFile);
      if (mf) { label = mf.projectName || name; category = mf?.boxplay?.category || 'prop'; }
    }
    out.push({
      name, label, category, hasProject, hasSource,
      projectFile: hasProject ? `voxa/${name}.voxaproject` : null,
      sourceFile: hasSource ? `voxa/${name}.model.json` : null,
      previewFile: fs.existsSync(preview) ? `voxa/${name}-preview.png` : null,
      modified: Math.max(hasProject ? fs.statSync(projFile).mtimeMs : 0, hasSource ? fs.statSync(srcFile).mtimeMs : 0),
    });
  }
  out.sort((a, b) => b.modified - a.modified);
  return out;
}

function psDialog(kind, prompt, exts) {
  const q = (x) => String(x || '').replace(/'/g, "''");
  let script;
  if (kind === 'folder') {
    script = `Add-Type -AssemblyName System.Windows.Forms; [Console]::OutputEncoding=[Text.Encoding]::UTF8; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = '${q(prompt || '选择文件夹')}'; if ($d.ShowDialog() -eq 'OK') { Write-Output $d.SelectedPath }`;
  } else {
    const pat = exts && exts.length ? exts.map((e) => '*.' + e).join(';') : '';
    const filter = (pat ? `${pat}|${pat}|` : '') + '所有文件 (*.*)|*.*';
    script = `Add-Type -AssemblyName System.Windows.Forms; [Console]::OutputEncoding=[Text.Encoding]::UTF8; $d = New-Object System.Windows.Forms.OpenFileDialog; $d.Title = '${q(prompt || '选择文件')}'; $d.Filter = '${q(filter)}'; if ($d.ShowDialog() -eq 'OK') { Write-Output $d.FileName }`;
  }
  return new Promise((resolve) => {
    execFile('powershell', ['-NoProfile', '-NonInteractive', '-STA', '-Command', script], { timeout: 300000 }, (err, stdout) => {
      if (err) return resolve(null);
      const lines = String(stdout || '').trim().split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
      resolve(lines.length ? lines[lines.length - 1] : null);
    });
  });
}
async function dialogPickFolder(prompt) {
  if (IS_WIN) return psDialog('folder', prompt);
  const script = `POSIX path of (choose folder with prompt ${JSON.stringify(prompt || '选择文件夹')})`;
  return new Promise((resolve) => {
    execFile('osascript', ['-e', script], { timeout: 300000 }, (err, stdout) => {
      if (err) return resolve(null);
      resolve(stdout.trim().replace(/\/$/, '') || null);
    });
  });
}
async function dialogPickFile(prompt, exts) {
  if (IS_WIN) return psDialog('file', prompt, exts);
  let script = `POSIX path of (choose file with prompt ${JSON.stringify(prompt || '选择文件')}`;
  if (exts && exts.length) {
    script = `POSIX path of (choose file with prompt ${JSON.stringify(prompt || '选择文件')} of type {${exts.map((e) => `"${e}"`).join(', ')}})`;
  } else script += ')';
  return new Promise((resolve) => {
    execFile('osascript', ['-e', script], { timeout: 300000 }, (err, stdout) => {
      if (err) return resolve(null);
      resolve(stdout.trim() || null);
    });
  });
}

/* ------------------------------ 新建 Box3 项目处理 ------------------------------ */

function starterBlocksList() {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(PUBLIC, 'data', 'blocks.json'), 'utf8'));
    return Object.keys(data.blocks).filter((n) => n !== 'air');
  } catch { return ['grass', 'dirt', 'stone', 'wood', 'plank_01', 'red_light']; }
}

function makeStarterScene(title) {
  return {
    id: 'main',
    name: title || '主场景',
    layout: {
      regions: [
        { min: [-5, 0, -5], max: [5, 0, 5], block: 'grass' },
        { min: [-2, 1, -2], max: [2, 1, 2], block: 'light_grey_stone_brick' },
      ],
      blocks: [
        { position: [2, 2, 2], block: 'wood' },
        { position: [2, 3, 2], block: 'wood' },
        { position: [2, 4, 2], block: 'plank_01' },
        { position: [2, 5, 2], block: 'red_light' },
        { position: [-2, 2, -2], block: 'red_brick_wall' },
        { position: [-2, 3, -2], block: 'red_brick_wall' },
        { position: [-1, 2, -2], block: 'red_brick_wall' },
        { position: [-1, 3, -2], block: 'window' },
        { position: [0, 2, -2], block: 'red_brick_wall' },
        { position: [0, 3, -2], block: 'red_brick_wall' },
        { position: [3, 2, -3], block: 'water' },
        { position: [4, 2, -3], block: 'water' },
        { position: [3, 2, -4], block: 'water' },
        { position: [4, 2, -4], block: 'water' },
      ],
    },
    config: { spawn: [0.5, 2.2, 5.5], yaw: 0, range: 256, originalPlayer: false, environment: { timeOfDay: 0.35 } },
    placements: [],
  };
}

function writeTemplateProject(dir, { name, title, pkgName }, tplId = 'box3-starter') {
  const tplDir = path.join(TEMPLATE_DIR, /^[a-z0-9-]+$/.test(String(tplId || '')) ? tplId : 'box3-starter');
  const srcRoot = fs.existsSync(tplDir) ? tplDir : TEMPLATE;
  fs.mkdirSync(dir, { recursive: true });
  const copy = (src, dest) => {
    for (const e of fs.readdirSync(src, { withFileTypes: true })) {
      const s = path.join(src, e.name), d = path.join(dest, e.name);
      if (e.isDirectory()) { fs.mkdirSync(d, { recursive: true }); copy(s, d); }
      else {
        let target = d;
        if (e.name.endsWith('.tmpl')) target = d.slice(0, -'.tmpl'.length);
        let content = fs.readFileSync(s, 'utf8');
        content = content.replaceAll('{{slug}}', pkgName).replaceAll('{{title}}', title).replaceAll('{{name}}', name);
        fs.writeFileSync(target, content);
      }
    }
  };
  copy(srcRoot, dir);
  // 主场景
  const scene = makeStarterScene(title);
  fs.mkdirSync(path.join(dir, 'src', 'scenes'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'src', 'scenes', 'main.scene.json'), JSON.stringify(scene, null, 2));
  // 方块清单（全量，保证任何方块都能直接放）
  fs.writeFileSync(path.join(dir, 'config', 'boxplay-box3.json'), JSON.stringify({ version: 1, blocks: starterBlocksList() }, null, 1));
  // boxplay.json
  const boxplay = {
    $schema: './node_modules/@boxplay/sdk/schema.json',
    schemaVersion: 1,
    outputDir: 'dist',
    entry: 'index.html',
    routing: 'spa',
    metadata: { title, description: `${name} — 由 Box3 Studio 创建`, tags: ['Box3', '体素'] },
  };
  fs.writeFileSync(path.join(dir, 'boxplay.json'), JSON.stringify(boxplay, null, 2) + '\n');
  return scene;
}

/* --------------------- 预览代理服务器（独立端口，去掉 CSP） --------------------- */
// boxplay dev 返回 frame-ancestors none，无法直接 iframe 嵌入；这里在 127.0.0.1:(PORT+1)
// 起一个透明反代转发到当前 dev 端口，并剥离 CSP / frame 相关安全头。
let devProxyUpstream = 0;
const PREVIEW_PORT = Number(process.env.BOX3_STUDIO_PREVIEW_PORT || (PORT + 1));
const previewProxy = http.createServer((req, res) => {
  const upstream = devProxyUpstream;
  if (!upstream) { res.writeHead(502, { 'content-type': 'text/html; charset=utf-8' }); res.end('<body style="background:#10131b;color:#9aa4b8;font-family:sans-serif;padding:40px">当前没有运行中的本地预览</body>'); return; }
  const upOrigin = 'http://127.0.0.1:' + upstream;
  const pxOrigin = 'http://127.0.0.1:' + PREVIEW_PORT;
  const headers = {
    ...req.headers,
    host: '127.0.0.1:' + upstream,
    referer: upOrigin + '/',
    'accept-encoding': 'identity',
    'sec-fetch-dest': 'iframe',
    'sec-fetch-mode': 'navigate',
    'sec-fetch-site': 'same-origin',
  };
  const preq = http.request({ host: '127.0.0.1', port: upstream, path: req.url, method: req.method, headers }, (pres) => {
    const drop = new Set(['content-security-policy', 'content-security-policy-report-only', 'x-frame-options', 'cross-origin-opener-policy', 'cross-origin-embedder-policy', 'cross-origin-resource-policy', 'permissions-policy', 'strict-transport-security', 'content-encoding', 'content-length', 'transfer-encoding', 'connection']);
    const outHeaders = {};
    for (const [k, v] of Object.entries(pres.headers)) {
      if (drop.has(k.toLowerCase())) continue;
      outHeaders[k] = v;
    }
    const ct = String(pres.headers['content-type'] || '');
    if (/text\/|javascript|json|xml|svg/.test(ct)) {
      const chunks = [];
      pres.on('data', (c) => chunks.push(c));
      pres.on('end', () => {
        let body = Buffer.concat(chunks).toString('utf8');
        body = body.split(upOrigin).join(pxOrigin);
        body = body.replace(/<meta[^>]+http-equiv=["']?content-security-policy["']?[^>]*>/gi, '');
        outHeaders['content-type'] = ct;
        outHeaders['cache-control'] = 'no-store';
        outHeaders['content-length'] = Buffer.byteLength(body);
        try { res.writeHead(pres.statusCode || 200, outHeaders); res.end(body); } catch { /* ignore */ }
      });
    } else {
      try { res.writeHead(pres.statusCode || 200, outHeaders); } catch { /* ignore */ }
      pres.pipe(res);
    }
  });
  preq.on('error', (e) => {
    try { res.writeHead(502, { 'content-type': 'text/html; charset=utf-8' }); res.end('<body style="background:#10131b;color:#9aa4b8;font-family:sans-serif;padding:40px">本地预览未就绪：' + e.message + '</body>'); } catch { /* ignore */ }
  });
  req.pipe(preq);
});
previewProxy.on('error', (e) => { console.warn('[Box3 Studio] 预览代理端口不可用：' + e.message); });
previewProxy.listen(PREVIEW_PORT, '127.0.0.1');

/* ---------------------------------- HTTP 路由 ---------------------------------- */

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    const p = decodeURIComponent(url.pathname);

    /* ------------------------------ 静态资源 ------------------------------ */
    if (req.method === 'GET' && !p.startsWith('/api/')) {
      let file = p === '/' ? '/index.html' : p;
      const full = path.join(PUBLIC, path.normalize(file).replace(/^(\.\.[/\\])+/, ''));
      if (!full.startsWith(PUBLIC) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
        res.writeHead(404); res.end('Not found'); return;
      }
      const cacheControl = p.startsWith('/vendor/') || p.startsWith('/data/') ? 'public, max-age=3600' : 'no-cache';
      sendStatic(req, res, full, cacheControl);
      return;
    }

    /* ------------------------------ API ------------------------------ */
    if (req.method === 'GET' && p === '/api/health') {
      return ok(res, { ok: true, pid: process.pid, version: APP_VERSION, uptime: Math.floor(process.uptime()), rssMB: Math.round(process.memoryUsage().rss / 1048576), ts: Date.now() });
    }
    if (req.method === 'GET' && p === '/api/jobs') {
      const list = [...jobs.values()].slice(-30).reverse().map((j) => ({ id: j.id, projectId: j.projectId, action: j.action, status: j.status, code: j.code, startedAt: j.startedAt, endedAt: j.endedAt }));
      return ok(res, { jobs: list });
    }
    if (req.method === 'GET' && p === '/api/events') return ok(res, { events: serverEvents });
    if (req.method === 'GET' && p === '/api/system-info') return ok(res, systemInfoPayload());
    if (req.method === 'GET' && p === '/api/templates') return ok(res, { templates: listTemplates(), default: 'box3-starter' });
    if (req.method === 'GET' && p === '/api/backups') return ok(res, listBackups());
    if (req.method === 'GET' && p === '/api/search') return ok(res, globalSearch(String(url.searchParams.get('q') || ''), url.searchParams.get('project') || ''));
    if (req.method === 'DELETE' && p.startsWith('/api/backups/')) {
      const name = path.basename(decodeURIComponent(p.slice('/api/backups/'.length)));
      const f = path.join(CONFIG_DIR, 'backups', name);
      if (!name.endsWith('.zip') || !fs.existsSync(f)) return fail(res, 404, '备份不存在');
      try { fs.rmSync(f, { force: true }); } catch (e) { return fail(res, 500, e.message); }
      return ok(res, { ok: true });
    }

    if (req.method === 'GET' && p === '/api/profile') return ok(res, { profile: getProfile() });
    if (req.method === 'POST' && p === '/api/profile') {
      const b = await readBody(req);
      return ok(res, { profile: saveProfile(b || {}) });
    }
    /* ---------------- BoxPlay 账号（真实 BoxPlay / dao3.fun 设备授权） ---------------- */
    if (req.method === 'GET' && p === '/api/boxplay') {
      return ok(res, await boxplayStatus());
    }
    if (p === '/api/boxplay/login') {
      if (req.method === 'GET') return ok(res, boxplayLoginView(bpLoginState));
      if (req.method === 'POST') return ok(res, boxplayLoginView(boxplayLoginStart()));
      if (req.method === 'DELETE') {
        if (bpLoginState && bpLoginState.proc) { try { bpLoginState.proc.kill('SIGTERM'); } catch { /* ignore */ } }
        bpLoginState = null;
        return ok(res, { status: 'idle' });
      }
    }
    if (req.method === 'POST' && p === '/api/boxplay/logout') {
      try { const s = boxplayArgs(['logout']); spawnSync(s.cmd, s.args, { env: childEnv(), timeout: 20000, encoding: 'utf8' }); } catch { /* ignore */ }
      return ok(res, await boxplayStatus());
    }

    /* ---------------- 1.8.0：BoxPlay CLI 全功能（体检 / 云端接管 / 素材库 / 交付 / 导入） ---------------- */
    if (req.method === 'GET' && p === '/api/boxplay/cloud') {
      return ok(res, { status: await boxplayStatus(), works: boxplayCloudWorks() });
    }
    if (req.method === 'GET' && p === '/api/boxplay/doctor') {
      const q = new URL(req.url, 'http://127.0.0.1');
      const pid = q.searchParams.get('projectId');
      let cwd = ROOT;
      if (pid) { try { cwd = getProject(pid).path; } catch { /* 用根目录 */ } }
      const args = ['doctor'];
      if (q.searchParams.get('online') === '1') args.push('--online');
      const r = await runBoxplayCapture(args, { cwd, timeout: 60000 });
      return ok(res, { ok: r.ok, result: r.json, error: r.error || null, tail: r.json ? '' : (r.tail || '').slice(-2000) });
    }
    if (req.method === 'GET' && p === '/api/boxplay/check-update') {
      const force = /[?&]force=1/.test(req.url);
      if (!bpUpdateCache.data || force || Date.now() - bpUpdateCache.at > 10 * 60 * 1000) {
        const r = await runBoxplayCapture(['check-update'], { timeout: 25000 });
        bpUpdateCache = { at: Date.now(), data: r.json || { error: r.error || r.tail || '检查更新失败', currentVersion: boxplayVersion(), latestVersion: '', updateAvailable: false } };
      }
      return ok(res, { ...bpUpdateCache.data, currentVersion: bpUpdateCache.data.currentVersion || boxplayVersion() });
    }
    if (req.method === 'POST' && p === '/api/boxplay/setup') {
      let s;
      try { s = boxplayArgs(['setup']); } catch (e) { return fail(res, 500, '内嵌 CLI 不可用：' + (e.message || e)); }
      const job = startJob('boxplay', 'boxplay-setup', [{ label: 'boxplay setup（安装 Skills / MCP / CLI 入口）', cmd: s.cmd, args: s.args, cwd: HOME, stopOnError: false }]);
      pushEvent('boxplay', '运行 boxplay setup（安装 Skills / MCP / CLI）');
      return ok(res, { jobId: job.id });
    }
    if (req.method === 'POST' && p === '/api/boxplay/link') {
      const b = await readBody(req);
      const wid = cleanWorkId(b.workId);
      if (!wid) return fail(res, 400, '作品 ID 格式不对（应形如 4d1d66dd-16b8-418d-9872-6188f9c6bf8e）');
      let project;
      try { project = getProject(b.projectId); } catch (e) { return fail(res, 404, (e && e.message) || '项目不存在'); }
      const r = await runBoxplayCapture(['link', wid], { cwd: project.path, timeout: 30000 });
      if (!r.ok) return fail(res, 502, '关联失败：' + (r.error || r.tail || '请检查作品 ID 与 BoxPlay 登录状态'));
      const bj = readBoxplayJson(project.path);
      if (bj.workId !== wid) { bj.workId = wid; writeBoxplayJson(project.path, bj); }
      pushEvent('boxplay', `项目「${projectSummary(project).title}」已关联云端作品 ${wid}`, { projectId: project.id });
      return ok(res, { ok: true, workId: wid, output: (r.stdout || '').trim().slice(0, 300) || 'Linked the BoxPlay work.' });
    }
    if (req.method === 'POST' && p === '/api/boxplay/takeover') {
      const b = await readBody(req);
      const wid = cleanWorkId(b.workId);
      if (!wid) return fail(res, 400, '请输入 BoxPlay 作品 ID（形如 4d1d66dd-16b8-418d-9872-6188f9c6bf8e）');
      const cfg = loadConfig();
      const existing = cfg.projects.find((pp) => cleanWorkId(readBoxplayJson(pp.path).workId) === wid);
      if (existing) return ok(res, { existing: projectSummary(existing), workId: wid });
      const title = String(b.title || '').trim().slice(0, 60) || ('云端作品 ' + wid.slice(0, 8));
      const parent = b.parentDir && fs.existsSync(b.parentDir) ? b.parentDir : cfg.workspace;
      fs.mkdirSync(parent, { recursive: true });
      const baseName = safeFileName(title) || 'boxplay-work';
      let dir = path.join(parent, baseName); let n = 2;
      while (fs.existsSync(dir)) { dir = path.join(parent, `${baseName}-${n++}`); }
      const pkgName = slugifyPkg(title, 'box3-cloud-' + Date.now().toString(36));
      const tplId = listTemplates().some((x) => x.id === b.template) ? b.template : 'box3-starter';
      try { writeTemplateProject(dir, { name: path.basename(dir), title, pkgName }, tplId); } catch (e) { return fail(res, 500, '写入模板失败: ' + e.message); }
      const bj = readBoxplayJson(dir);
      bj.workId = wid;
      bj.metadata = Object.assign({}, bj.metadata || {}, { title, description: String(b.description || '').trim().slice(0, 300) || (title + ' · 从 BoxPlay 云端接管') });
      if (Array.isArray(b.tags) && b.tags.length) bj.metadata.tags = b.tags.map((t) => String(t).trim().slice(0, 20)).filter(Boolean).slice(0, 8);
      writeBoxplayJson(dir, bj);
      const item = registerProject(dir);
      const lr = await runBoxplayCapture(['link', wid], { cwd: dir, timeout: 30000 });
      const bj2 = readBoxplayJson(dir);
      if (bj2.workId !== wid) { bj2.workId = wid; writeBoxplayJson(dir, bj2); }
      let jobId = null;
      try {
        const s = boxplayArgs(['sdk', 'box3']);
        jobId = startJob(item.id, 'create', [
          { label: '安装 @boxplay/box3 与 @boxplay/sdk（boxplay sdk box3）', cmd: s.cmd, args: s.args, cwd: dir },
          npmStep('安装其余依赖（内嵌 npm install）', ['install', '--no-audit', '--no-fund'], dir),
        ]).id;
      } catch { /* 依赖安装失败不影响接管 */ }
      pushEvent('boxplay', `从云端接管作品「${title}」（${wid}）→ 本地工程 ${path.basename(dir)}`, { projectId: item.id });
      return ok(res, { project: projectSummary(item), workId: wid, linked: !!lr.ok, linkMessage: lr.ok ? '' : (lr.error || '关联将在下一次上传时校验'), jobId });
    }
    if (req.method === 'POST' && p === '/api/boxplay/assets/search') {
      const b = await readBody(req);
      const kw = String(b.query || '').trim().split(/\s+/).filter(Boolean).slice(0, 6).map((x) => x.replace(/[^\w\u4e00-\u9fa5.-]/g, '').slice(0, 40)).filter(Boolean);
      const args = ['assets', 'search', ...kw];
      if (b.scope === 'mine') args.push('--scope', 'mine');
      if (b.category && /^[a-z-]{2,30}$/.test(String(b.category))) args.push('--category', String(b.category));
      args.push('--limit', String(Math.max(1, Math.min(18, Number(b.limit) || 12))));
      if (b.cursor && /^[A-Za-z0-9_=/+.-]{1,240}$/.test(String(b.cursor))) args.push('--cursor', String(b.cursor));
      const r = await runBoxplayCapture(args, { timeout: 45000 });
      if (!r.json) return fail(res, 502, '素材搜索失败：' + (r.error || r.tail || '无返回'));
      const j = r.json;
      const models = (Array.isArray(j.models) ? j.models : []).map((mm) => ({
        id: mm.id, shortId: mm.shortId || '', label: mm.label || '', description: mm.description || '', category: mm.category || '', format: mm.format || '',
        parts: mm.parts || 0, motions: (mm.motions || []).map((x) => x.name || x.id).slice(0, 8), canImport: mm.canImport !== false,
        author: mm.author ? { name: mm.author.name || '', handle: mm.author.handle || '', official: !!mm.author.official } : null,
        modelUrl: mm.modelUrl || '', previewUrl: mm.previewUrl || '',
      }));
      return ok(res, { models, total: Number.isFinite(j.total) ? j.total : models.length, nextCursor: j.nextCursor || null });
    }
    if (req.method === 'POST' && p === '/api/boxplay/import/scan') {
      const b = await readBody(req);
      const file = b.file ? path.resolve(String(b.file)) : '';
      if (!file || !fs.existsSync(file)) return fail(res, 400, '找不到 .boxproject 文件');
      const r = await runBoxplayCapture(['import', file, '--list-maps'], { timeout: 90000 });
      if (!r.ok) return fail(res, 502, '读取 .boxproject 失败：' + (r.error || r.tail || ''));
      return ok(res, { file, maps: r.json ? (Array.isArray(r.json.maps) ? r.json.maps : r.json) : null, raw: r.json ? '' : (r.stdout || '').trim().slice(-6000) });
    }
    if (req.method === 'POST' && p === '/api/boxplay/import/start') {
      const b = await readBody(req);
      const file = b.file ? path.resolve(String(b.file)) : '';
      if (!file || !fs.existsSync(file)) return fail(res, 400, '找不到 .boxproject 文件');
      const cfg = loadConfig();
      const base = safeFileName(b.name || path.basename(file).replace(/\.boxproject$/i, '')) || 'imported-map';
      let outDir;
      if (b.outDir) outDir = path.resolve(String(b.outDir));
      else {
        outDir = path.join(cfg.workspace, base);
        let n = 2;
        while (fs.existsSync(outDir) && n < 60) outDir = path.join(cfg.workspace, `${base}-${n++}`);
      }
      fs.mkdirSync(path.dirname(outDir), { recursive: true });
      const args = ['import', file, '--out', outDir];
      const maps = Array.isArray(b.maps) ? b.maps.map((x) => String(x)).filter((x) => /^[A-Za-z0-9_.:-]{1,100}$/.test(x)).slice(0, 60) : [];
      for (const mid of maps) args.push('--map', mid);
      if (b.entryMap && /^[A-Za-z0-9_.:-]{1,100}$/.test(String(b.entryMap))) args.push('--entry-map', String(b.entryMap));
      if (b.blockSchema === 'current' || b.blockSchema === 'legacy') args.push('--block-schema', b.blockSchema);
      if (b.allowMissingTerrain) args.push('--allow-missing-terrain');
      let s;
      try { s = boxplayArgs(args); } catch (e) { return fail(res, 500, '内嵌 CLI 不可用：' + (e.message || e)); }
      const job = startJob('import', 'boxplay-import', [
        { label: '导入 .boxproject（boxplay import）', cmd: s.cmd, args: s.args, cwd: path.dirname(outDir) },
        npmStep('安装依赖（内嵌 npm install）', ['install', '--no-audit', '--no-fund'], outDir, { stopOnError: false }),
      ]);
      pushEvent('boxplay', `导入 .boxproject → ${outDir}`);
      return ok(res, { jobId: job.id, outDir });
    }

    /* ---------------- 发布到 BoxPlay（boxplay upload → 确认 → 作品 / 公开更新） ---------------- */
    if (req.method === 'POST' && p === '/api/boxplay-publish') {
      const b = await readBody(req);
      let project;
      try { project = getProject(b.projectId); } catch (e) { return fail(res, 404, (e && e.message) || '项目不存在'); }
      const sum = projectSummary(project);
      if (sum.kind !== 'map' && sum.kind !== 'box3') return fail(res, 400, '这个项目类型不支持发布');
      const bp = await boxplayStatus();
      if (!bp.authenticated) return fail(res, 403, '还没有登录 BoxPlay，先到「账号」页登录再发布');
      const st = startBoxplayPublish(project, { version: b.version, notes: b.notes, publish: !!b.publish });
      return ok(res, { publish: bpPubView(st) });
    }
    {
      const m = p.match(/^\/api\/boxplay-publish\/(bp-[a-z0-9-]+)(\/cancel)?$/);
      if (m) {
        const st = bpPubs.get(m[1]);
        if (!st) return fail(res, 404, '发布任务不存在或已过期');
        if (req.method === 'POST' && m[2] === '/cancel') {
          st.cancelled = true;
          if (st.proc) { try { st.proc.kill('SIGTERM'); } catch { /* ignore */ } }
          return ok(res, { publish: bpPubView(st) });
        }
        if (req.method === 'GET') return ok(res, { publish: bpPubView(st) });
      }
    }

    if (req.method === 'GET' && p === '/api/worlds') {
      const cfg = loadConfig();
      const worlds = cfg.projects.map(projectSummary).filter((x) => x.kind === 'map' || x.kind === 'box3' || x.isBox3).sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
      return ok(res, { worlds });
    }
    if (req.method === 'GET' && p === '/api/publishes') {
      return ok(res, { publishes: loadPublishes().map((x) => ({ ...x, exists: !!(x.dir && fs.existsSync(x.dir)) })) });
    }
    const pubMatch = p.match(/^\/api\/publishes\/([a-z0-9-]+)(\/reveal|\/cover)?$/);
    if (pubMatch) {
      const list = loadPublishes();
      const rec = list.find((x) => x.id === pubMatch[1]);
      if (!rec) return fail(res, 404, '发布记录不存在');
      if (req.method === 'POST' && pubMatch[2] === '/reveal') {
        if (!rec.dir || !fs.existsSync(rec.dir)) return fail(res, 404, '发布包已不存在');
        revealPath(rec.dir);
        return ok(res, { ok: true });
      }
      if (req.method === 'GET' && pubMatch[2] === '/cover') {
        const f = rec.dir && path.join(rec.dir, 'cover.png');
        if (!f || !fs.existsSync(f)) return fail(res, 404, '没有封面');
        res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'max-age=60' });
        fs.createReadStream(f).pipe(res);
        return;
      }
      if (req.method === 'DELETE' && !pubMatch[2]) {
        try { if (rec.dir && rec.dir.startsWith(PUBLISH_DIR) && fs.existsSync(rec.dir)) fs.rmSync(rec.dir, { recursive: true, force: true }); } catch { /* ignore */ }
        savePublishes(list.filter((x) => x.id !== rec.id));
        return ok(res, { ok: true });
      }
      return fail(res, 404, '未知操作');
    }

    if (req.method === 'GET' && p === '/api/config') {
      const cfg = loadConfig();
      const bp = findBoxplay();
      return okGz(req, res, {
        workspace: cfg.workspace,
        projects: cfg.projects.map(projectSummary).sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0)),
        boxplay: {
          path: bp.embedded ? '内嵌 BoxPlay CLI' : bp.cmd,
          exists: !!bp.embedded || fs.existsSync(bp.cmd) || bp.cmd === 'boxplay' || bp.cmd === 'boxplay.cmd',
          embedded: !!bp.embedded,
          version: boxplayVersion(),
        },
        node: process.versions.node,
        electron: process.versions.electron || '',
        npmBundled: fs.existsSync(BUNDLED_NPM_CLI),
        builtinRuntime: !!process.versions.electron,
        home: HOME,
        platform: process.platform,
        version: APP_VERSION,
        repo: REPO_URL,
        site: SITE_URL,
        profile: getProfile(),
      });
    }

    if (req.method === 'POST' && p === '/api/dialog/pick-folder') {
      const b = await readBody(req);
      const picked = await dialogPickFolder(b.prompt);
      return ok(res, { path: picked });
    }
    if (req.method === 'POST' && p === '/api/dialog/pick-file') {
      const b = await readBody(req);
      const picked = await dialogPickFile(b.prompt, b.exts);
      return ok(res, { path: picked });
    }
    if (req.method === 'POST' && p === '/api/dialog/pick-vox') {
      const b = await readBody(req);
      const picked = await dialogPickFile(b.prompt || '选择 MagicaVoxel .vox 文件', ['vox']);
      if (!picked) return ok(res, { canceled: true });
      const st = fs.statSync(picked);
      if (st.size > 24 * 1024 * 1024) return fail(res, 413, '.vox 文件超过 24 MiB');
      return ok(res, { fileName: path.basename(picked), base64: fs.readFileSync(picked).toString('base64') });
    }

    if (req.method === 'POST' && p === '/api/projects/import-map') {
      const b = await readBody(req);
      const src = b.path && path.resolve(String(b.path));
      if (!src || !fs.existsSync(src)) return fail(res, 400, '找不到所选文件或文件夹');
      try { return ok(res, importGodaoMap(src)); } catch (e) { return fail(res, 400, e.message || String(e)); }
    }

    if (req.method === 'POST' && p === '/api/projects/open') {
      const b = await readBody(req);
      const dir = b.path && path.resolve(b.path);
      if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return fail(res, 400, '文件夹不存在');
      if (!fs.existsSync(path.join(dir, 'package.json')) && !fs.existsSync(path.join(dir, 'src'))) {
        // 不是 Box3 工程 → 尝试按「神岛地图导出包」导入（文件夹本身或其子目录含 voxel-sparse.gz）
        try { return ok(res, { ...importGodaoMap(dir), imported: 'map' }); } catch { /* fallthrough */ }
        return fail(res, 400, '这不是一个 Box3 项目文件夹（缺少 package.json / src），也不是神岛地图导出包（缺少 voxel-sparse.gz）');
      }
      const item = registerProject(dir);
      let scenesConverted = 0;
      try { scenesConverted = syncBox3ImportedScenes(dir); } catch { /* ignore */ }
      return ok(res, { project: projectSummary(item), scenesConverted });
    }

    if (req.method === 'POST' && p === '/api/projects/create') {
      const b = await readBody(req);
      const title = safeFileName(b.name) || '未命名项目';
      const cfg = loadConfig();
      const parent = b.parentDir && fs.existsSync(b.parentDir) ? b.parentDir : cfg.workspace;
      fs.mkdirSync(parent, { recursive: true });
      let dirName = safeFileName(b.name) || 'box3-project';
      let dir = path.join(parent, dirName);
      let n = 2;
      while (fs.existsSync(dir)) { dir = path.join(parent, `${dirName}-${n++}`); }
      const pkgName = slugifyPkg(b.slug || b.name, 'box3-game-' + Date.now().toString(36));
      const tplId = listTemplates().some((x) => x.id === b.template) ? b.template : 'box3-starter';
      try {
        writeTemplateProject(dir, { name: path.basename(dir), title, pkgName }, tplId);
      } catch (e) { return fail(res, 500, '写入模板失败: ' + e.message); }
      const item = registerProject(dir);
      const bp = boxplayArgs(['sdk', 'box3']);
      const job = startJob(hashId(dir), 'create', [
        { label: '安装 @boxplay/box3 与 @boxplay/sdk（boxplay sdk box3）', cmd: bp.cmd, args: bp.args, cwd: dir },
        npmStep('安装其余依赖（内嵌 npm install）', ['install', '--no-audit', '--no-fund'], dir),
      ]);
      pushEvent('project', `新建项目「${title}」（模板 ${tplId}）`, { projectId: item.id });
      return ok(res, { project: projectSummary(item), jobId: job.id });
    }

    let m;
    if ((m = p.match(/^\/api\/projects\/([a-f0-9]+)(\/.*)?$/))) {
      const project = getProject(m[1]);
      const sub = m[2] || '';

      if (req.method === 'GET' && sub === '') {
        try { syncBox3ImportedScenes(project.path); } catch { /* ignore */ }
        const scenes = scanScenes(project.path);
        return okGz(req, res, {
          project: projectSummary(project),
          tree: listTree(project.path, project.path),
          scenes, voxa: scanVoxa(project.path),
          hasNodeModules: fs.existsSync(path.join(project.path, 'node_modules', '@boxplay', 'box3')),
          hasScenesDir: fs.existsSync(path.join(project.path, 'src', 'scenes')),
          git: fs.existsSync(path.join(project.path, '.git')),
        });
      }
      if (req.method === 'GET' && sub === '/stats') {
        try { return ok(res, { stats: projectStats(project) }); } catch (e) { return fail(res, 500, e.message || String(e)); }
      }
      if (req.method === 'POST' && sub === '/inspect') {
        const r = await runBoxplayCapture(['inspect'], { cwd: project.path, timeout: 60000 });
        if (!r.json) return fail(res, 502, '项目体检失败：' + (r.error || r.tail || '未返回结果'));
        return ok(res, { inspect: r.json, ok: r.ok, error: r.error || null });
      }
      if (req.method === 'POST' && sub === '/check-online') {
        const r = await runBoxplayCapture(['check', 'dist', '--online'], { cwd: project.path, timeout: 90000 });
        if (!r.json) return fail(res, 502, '在线检查失败：' + (r.error || r.tail || '未返回结果'));
        return ok(res, { check: r.json, ok: r.ok });
      }
      if (req.method === 'POST' && sub === '/reveal') {
        revealPath(project.path);
        return ok(res, { ok: true });
      }
      if (req.method === 'GET' && sub === '/grep') {
        return ok(res, globalSearch(String(url.searchParams.get('q') || ''), project.id, 60));
      }
      if (req.method === 'POST' && sub === '/rename') {
        const b = await readBody(req);
        const title = String(b.title || '').trim().replace(/[\r\n\t]/g, ' ').slice(0, 48);
        if (!title) return fail(res, 400, '名称不能为空');
        try {
          const sum0 = projectSummary(project);
          if (sum0.kind === 'map') {
            const mf = path.join(project.path, 'map', 'meta.json');
            if (fs.existsSync(mf)) {
              const mm = JSON.parse(fs.readFileSync(mf, 'utf8'));
              mm.displayName = title; mm.name = title;
              fs.writeFileSync(mf, JSON.stringify(mm, null, 2));
            }
          }
          const bf = path.join(project.path, 'boxplay.json');
          if (fs.existsSync(bf)) {
            const bj = JSON.parse(fs.readFileSync(bf, 'utf8'));
            bj.metadata = Object.assign({}, bj.metadata || {}, { title });
            fs.writeFileSync(bf, JSON.stringify(bj, null, 2) + '\n');
          }
          const cfg = loadConfig();
          const item = cfg.projects.find((x) => path.resolve(x.path) === path.resolve(project.path));
          if (item) { item.name = title; saveConfig(cfg); }
        } catch (e) { return fail(res, 500, '改名失败：' + (e.message || e)); }
        pushEvent('project', `重命名项目为「${title}」`, { projectId: project.id });
        return ok(res, { project: projectSummary(getProject(project.id)) });
      }
      if (req.method === 'POST' && sub === '/duplicate') {
        try {
          const sum0 = projectSummary(project);
          const parent = path.dirname(project.path);
          const base = path.basename(project.path).replace(/ 副本\d*$/, '') + ' 副本';
          let dest = path.join(parent, base); let n = 2;
          while (fs.existsSync(dest)) dest = path.join(parent, `${base}${n++}`);
          copyProjectTree(project.path, dest, sum0.kind === 'map' ? new Set() : new Set(['node_modules', 'dist', 'dist-ssr', '.vite', '.cache']));
          if (sum0.kind === 'map') {
            const mf = path.join(dest, 'map', 'meta.json');
            if (fs.existsSync(mf)) {
              const mm = JSON.parse(fs.readFileSync(mf, 'utf8'));
              mm.displayName = (mm.displayName || mm.name || sum0.title) + ' 副本';
              mm.name = mm.displayName;
              fs.writeFileSync(mf, JSON.stringify(mm, null, 2));
            }
          }
          const item = registerProject(dest);
          pushEvent('project', `复制项目「${sum0.title}」`, { projectId: item.id });
          return ok(res, { project: projectSummary(item) });
        } catch (e) { return fail(res, 500, '复制失败：' + (e.message || e)); }
      }
      if (req.method === 'POST' && sub === '/backup') {
        try {
          const res0 = backupProject(project);
          return res0.ok ? ok(res, res0) : fail(res, 500, res0.error);
        } catch (e) { return fail(res, 500, '备份失败：' + (e.message || e)); }
      }
      if (req.method === 'POST' && sub === '/close') {
        const cfg = loadConfig();
        cfg.projects = cfg.projects.filter((x) => path.resolve(x.path) !== path.resolve(project.path));
        saveConfig(cfg);
        return ok(res, { ok: true });
      }
      if (req.method === 'GET' && sub === '/tree') {
        return ok(res, { tree: listTree(project.path, project.path), scenes: scanScenes(project.path), voxa: scanVoxa(project.path) });
      }
      if (req.method === 'GET' && sub === '/file') {
        const rel = url.searchParams.get('path') || '';
        const full = safeJoin(project.path, rel);
        if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) return fail(res, 404, '文件不存在');
        const st = fs.statSync(full);
        if (st.size > 3 * 1024 * 1024) return fail(res, 413, '文件过大（>3MB），请用外部编辑器');
        const content = fs.readFileSync(full, 'utf8');
        return ok(res, { path: rel, content, mtime: st.mtimeMs });
      }
      if (req.method === 'PUT' && sub === '/file') {
        const b = await readBody(req);
        const rel = b.path || '';
        if (!rel || rel.startsWith('/') || rel.includes('..')) return fail(res, 400, '非法路径');
        const top = rel.split('/')[0];
        if (SKIP_DIRS.has(top)) return fail(res, 400, '该目录不允许编辑');
        const full = safeJoin(project.path, rel);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, typeof b.content === 'string' ? b.content : JSON.stringify(b.content, null, 2));
        return ok(res, { ok: true, mtime: fs.statSync(full).mtimeMs });
      }
      if (req.method === 'POST' && sub === '/file') {
        const b = await readBody(req);
        const rel = String(b.path || '').replace(/^\/+/, '');
        if (!rel || rel.includes('..')) return fail(res, 400, '非法路径');
        const full = safeJoin(project.path, rel);
        if (fs.existsSync(full)) return fail(res, 409, '文件已存在');
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, typeof b.content === 'string' ? b.content : '');
        return ok(res, { ok: true });
      }
      if (req.method === 'POST' && sub === '/mkdir') {
        const b = await readBody(req);
        const rel = String(b.path || '').replace(/^\/+/, '');
        if (!rel || rel.includes('..')) return fail(res, 400, '非法路径');
        fs.mkdirSync(safeJoin(project.path, rel), { recursive: true });
        return ok(res, { ok: true });
      }
      if (req.method === 'DELETE' && sub === '/file') {
        const rel = url.searchParams.get('path') || '';
        if (!rel || rel.includes('..') || SKIP_DIRS.has(rel.split('/')[0])) return fail(res, 400, '非法路径');
        const full = safeJoin(project.path, rel);
        if (fs.existsSync(full)) fs.rmSync(full, { recursive: true, force: true });
        return ok(res, { ok: true });
      }
      if (req.method === 'GET' && sub === '/raw') {
        const rel = url.searchParams.get('path') || '';
        const full = safeJoin(project.path, rel);
        if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) return fail(res, 404, '文件不存在');
        res.writeHead(200, { 'content-type': mimeOf(full), 'cache-control': 'no-store' });
        fs.createReadStream(full).pipe(res);
        return;
      }

      /* ---------- 内核运行（dao3 GameRuntime）：真实世界数据 + 完整 meta ---------- */
      if (req.method === 'GET' && sub === '/kernel-world') {
        try { return okGz(req, res, buildKernelWorldCached(project)); } catch (e) { return fail(res, 500, e.message || String(e)); }
      }
      if (req.method === 'GET' && sub.startsWith('/kernel-pic/')) {
        const rest = decodeURIComponent(sub.slice('/kernel-pic/'.length));
        const base = path.basename(rest);
        const full = path.join(project.path, 'public', 'images', base);
        if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) return fail(res, 404, '图片不存在: ' + base);
        res.writeHead(200, { 'content-type': mimeOf(full), 'cache-control': 'no-store' });
        fs.createReadStream(full).pipe(res);
        return;
      }

      /* ---------- 神岛地图资源（音乐 / 界面 / 天气 / 模型） ---------- */
      if (req.method === 'GET' && sub === '/map/assets') {
        return ok(res, scanMapAssets(project.path));
      }
      /* 1.10.0：天气面板编辑写回 Box3 导入工程的 config.json / presentation.json */
      if (req.method === 'POST' && sub === '/box3-map/weather') {
        const idx = box3ImportIndex(project.path);
        if (!idx) return fail(res, 400, '这不是 Box3 导入工程');
        const b = await readBody(req);
        const mid = box3EntryMapId(idx);
        const mdir = path.join(project.path, 'src', 'scene', 'maps', mid);
        const cfgFile = path.join(mdir, 'config.json'), presFile = path.join(mdir, 'presentation.json');
        const cfg = readJsonAbs(cfgFile) || {}, pres = readJsonAbs(presFile) || {};
        const next = godaoEnvToBox3(cfg.environment, pres.weather, b && b.env ? b.env : {});
        cfg.environment = next.environment; pres.weather = next.weather;
        try {
          fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 2));
          fs.writeFileSync(presFile, JSON.stringify(pres));
        } catch (e) { return fail(res, 500, '写入失败：' + ((e && e.message) || e)); }
        return ok(res, { ok: true, environment: next.environment, weather: next.weather });
      }
      if (req.method === 'GET' && sub === '/cover') {
        const f = path.join(project.path, 'map', 'cover.png');
        if (!fs.existsSync(f)) return fail(res, 404, '没有封面');
        res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'max-age=10' });
        fs.createReadStream(f).pipe(res);
        return;
      }
      if (req.method === 'POST' && sub === '/publish') {
        const b = await readBody(req);
        const sum = projectSummary(project);
        const version = (safeFileName(b.version) || '1.0.0').slice(0, 24);
        const notes = String(b.notes || '').slice(0, 600);
        const now = Date.now();
        const recId = 'pub-' + now.toString(36) + '-' + crypto.randomBytes(2).toString('hex');
        const dir = path.join(PUBLISH_DIR, recId);
        try {
          if (sum.kind !== 'map' && b.mode !== 'boxplay') return fail(res, 400, 'Box3 工程请在发布流程中上传到 BoxPlay');
          fs.mkdirSync(dir, { recursive: true });
          if (sum.kind === 'map') {
            const mapSrc = path.join(project.path, 'map');
            for (const f of ['meta.json', 'voxel-sparse.gz', 'entities.json', 'cover.png']) {
              const s = path.join(mapSrc, f);
              if (fs.existsSync(s) && fs.statSync(s).isFile()) fs.copyFileSync(s, path.join(dir, f));
            }
            const cfgSrc = path.join(project.path, 'config');
            if (fs.existsSync(cfgSrc)) {
              fs.mkdirSync(path.join(dir, 'config'), { recursive: true });
              for (const f of fs.readdirSync(cfgSrc)) {
                const s = path.join(cfgSrc, f);
                try { if (fs.statSync(s).isFile() && !/\.log$/i.test(f)) fs.copyFileSync(s, path.join(dir, 'config', f)); } catch { /* skip */ }
              }
            }
          }
          const rec = {
            id: recId, projectId: project.id, title: sum.title, kind: sum.kind,
            version, notes, createdAt: now, size: dirFileSize(dir),
            voxels: sum.map?.voxels || 0, distinct: sum.map?.distinct || 0, shape: sum.map?.shape || null,
            dir, mode: sum.kind === 'map' ? 'publish' : 'boxplay',
          };
          fs.writeFileSync(path.join(dir, 'publish.json'), JSON.stringify(rec, null, 2));
          const list = loadPublishes(); list.unshift(rec); savePublishes(list);
          if (sum.kind === 'map') {
            try {
              const mf = path.join(project.path, 'map', 'meta.json');
              const mm = JSON.parse(fs.readFileSync(mf, 'utf8'));
              mm.lastPublish = { id: rec.id, version, at: now };
              fs.writeFileSync(mf, JSON.stringify(mm, null, 2));
            } catch { /* ignore */ }
          }
          return ok(res, { publish: rec });
        } catch (e) {
          return fail(res, 500, '发布失败：' + (e && e.message ? e.message : e));
        }
      }
      if (req.method === 'GET' && sub.startsWith('/asset/')) {
        const rel = sub.slice('/asset/'.length);
        let full;
        try { full = safeJoin(project.path, rel); } catch { return fail(res, 400, '非法路径'); }
        if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) return fail(res, 404, '资源不存在');
        const st = fs.statSync(full);
        const headers = { 'content-type': mimeOf(full), 'content-length': st.size, 'cache-control': 'no-store', 'accept-ranges': 'bytes' };
        const range = req.headers.range;
        if (range && /^bytes=\d*-\d*$/.test(range)) {
          const [a, b] = range.replace('bytes=', '').split('-');
          const start = a ? Number(a) : Math.max(0, st.size - Number(b || 0));
          const end = a && b ? Math.min(Number(b), st.size - 1) : st.size - 1;
          if (start > end || start >= st.size) { res.writeHead(416, { 'content-range': `bytes */${st.size}` }); res.end(); return; }
          res.writeHead(206, { ...headers, 'content-length': end - start + 1, 'content-range': `bytes ${start}-${end}/${st.size}` });
          fs.createReadStream(full, { start, end }).pipe(res);
          return;
        }
        res.writeHead(200, headers);
        fs.createReadStream(full).pipe(res);
        return;
      }

      /* ---------- 神岛地图数据（map/voxel-sparse.gz） ---------- */
      if (req.method === 'GET' && sub === '/map/meta') {
        const f = path.join(project.path, 'map', 'meta.json');
        if (!fs.existsSync(f)) return fail(res, 404, '这不是神岛地图项目');
        return ok(res, JSON.parse(fs.readFileSync(f, 'utf8')));
      }
      if (req.method === 'GET' && sub === '/map') {
        const f = path.join(project.path, 'map', 'voxel-sparse.gz');
        if (!fs.existsSync(f)) return fail(res, 404, '地图数据不存在');
        res.writeHead(200, { 'content-type': 'application/gzip', 'content-length': fs.statSync(f).size, 'cache-control': 'no-store' });
        fs.createReadStream(f).pipe(res);
        return;
      }
      if (req.method === 'POST' && sub === '/map') {
        const raw = await readRawBody(req);
        let payload;
        try { payload = JSON.parse(zlib.gunzipSync(raw).toString('utf8')); } catch (e) { return fail(res, 400, '无效的地图数据：' + e.message); }
        if (!Array.isArray(payload.indices) || !Array.isArray(payload.data)) return fail(res, 400, '缺少 indices / data');
        const dir = path.join(project.path, 'map');
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'voxel-sparse.gz'), raw);
        const voxels = payload.indices.length;
        const distinct = new Set(payload.data).size;
        try {
          const mf = path.join(dir, 'meta.json');
          const mm = fs.existsSync(mf) ? JSON.parse(fs.readFileSync(mf, 'utf8')) : { kind: 'godao-map' };
          mm.shape = payload.shape || mm.shape; mm.stride = payload.stride || mm.stride;
          mm.voxels = voxels; mm.distinct = distinct; mm.updatedAt = Date.now(); mm.sizeBytes = raw.length;
          fs.writeFileSync(mf, JSON.stringify(mm, null, 2));
        } catch { /* 摘要更新失败不影响保存 */ }
        return ok(res, { ok: true, voxels, distinct, bytes: raw.length });
      }

      /* ---------- 场景（方块搭建） ---------- */
      if (req.method === 'GET' && sub === '/scene') {
        const rel = url.searchParams.get('file') || '';
        const full = safeJoin(project.path, rel);
        if (!fs.existsSync(full)) return fail(res, 404, '场景文件不存在');
        return ok(res, { file: rel, scene: JSON.parse(fs.readFileSync(full, 'utf8')) });
      }
      if (req.method === 'POST' && sub === '/scene') {
        const b = await readBody(req);
        const id = slugifyPkg(b.id || b.name, 'scene') || ('scene-' + Date.now().toString(36));
        const rel = 'src/scenes/' + id + '.scene.json';
        const full = safeJoin(project.path, rel);
        if (fs.existsSync(full)) return fail(res, 409, '同名场景已存在');
        const scene = {
          id, name: safeFileName(b.name || id) || id,
          layout: { regions: [], blocks: [] },
          config: { spawn: [0.5, 1.6, 0.5], yaw: 0, range: 256, originalPlayer: false, environment: { timeOfDay: 0.35 } },
          placements: [],
        };
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, JSON.stringify(scene, null, 2));
        return ok(res, { file: rel, scene });
      }
      if (req.method === 'PUT' && sub === '/scene') {
        const b = await readBody(req);
        const rel = b.file || '';
        if (!rel.startsWith('src/scenes/') || !rel.endsWith('.scene.json')) return fail(res, 400, '非法场景路径');
        const full = safeJoin(project.path, rel);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, JSON.stringify(b.scene, null, 2));
        // 同步方块清单，保证放过的方块都能被打包
        try {
          const cfgFile = path.join(project.path, 'config', 'boxplay-box3.json');
          if (fs.existsSync(cfgFile)) {
            const cfg = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
            const have = new Set(cfg.blocks || []);
            const add = Array.isArray(b.blocks) ? b.blocks : [];
            let changed = false;
            for (const name of add) { if (name && name !== 'air' && !have.has(name)) { have.add(name); changed = true; } }
            if (changed) { cfg.blocks = [...have]; fs.writeFileSync(cfgFile, JSON.stringify(cfg, null, 1)); }
          }
        } catch { /* 忽略清单同步失败 */ }
        return ok(res, { ok: true, mtime: fs.statSync(full).mtimeMs });
      }
      if (req.method === 'DELETE' && sub === '/scene') {
        const rel = url.searchParams.get('file') || '';
        if (!rel.startsWith('src/scenes/') || !rel.endsWith('.scene.json')) return fail(res, 400, '非法场景路径');
        const full = safeJoin(project.path, rel);
        if (fs.existsSync(full)) fs.rmSync(full, { force: true });
        return ok(res, { ok: true });
      }

      /* ---------- Voxa 模型 ---------- */
      if (req.method === 'GET' && sub === '/voxa') {
        return ok(res, { models: scanVoxa(project.path) });
      }
      if ((m = sub.match(/^\/voxa\/([a-z][a-z0-9_]{0,23})\/source$/)) && req.method === 'GET') {
        const src = path.join(project.path, 'voxa', m[1] + '.model.json');
        if (!fs.existsSync(src)) return fail(res, 404, '该模型没有可编辑源码（可能来自外部 .voxaproject）');
        return ok(res, { name: m[1], model: JSON.parse(fs.readFileSync(src, 'utf8')) });
      }
      if ((m = sub.match(/^\/voxa\/([a-z][a-z0-9_]{0,23})$/)) && req.method === 'POST') {
        const name = m[1];
        const b = await readBody(req);
        const model = b.model;
        if (!model || !Array.isArray(model.operations)) return fail(res, 400, '缺少 model.operations');
        const dir = path.join(project.path, 'voxa');
        fs.mkdirSync(dir, { recursive: true });
        const srcFile = path.join(dir, name + '.model.json');
        const payload = {
          label: String(model.label || name).slice(0, 60), category: model.category || 'prop', mode: 'replace',
          operations: model.operations,
        };
        fs.writeFileSync(srcFile, JSON.stringify(payload, null, 2));
        const bp = boxplayArgs(['voxa', 'build', name, 'voxa/' + name + '.model.json']);
        const r = await runCapture(bp.cmd, bp.args, project.path, 120000);
        if (r.code !== 0) return ok(res, { ok: false, error: briefCliError(r.stderr || r.stdout, 'voxa build 失败'), log: r.stdout + r.stderr });
        const modelList = scanVoxa(project.path);
        return ok(res, { ok: true, log: r.stdout, models: modelList, model: modelList.find((x) => x.name === name) });
      }
      if ((m = sub.match(/^\/voxa\/([a-z][a-z0-9_]{0,23})\/(preview|export)$/)) && req.method === 'POST') {
        const name = m[1]; const kind = m[2];
        const bp = kind === 'preview'
          ? boxplayArgs(['voxa', 'preview', name])
          : boxplayArgs(['voxa', 'export', name, '--glb', 'public/assets/models/' + name + '.glb']);
        const r = await runCapture(bp.cmd, bp.args, project.path, 180000);
        if (r.code !== 0) return ok(res, { ok: false, error: briefCliError(r.stderr || r.stdout, 'voxa 命令失败'), log: r.stdout + r.stderr });
        const models = scanVoxa(project.path);
        return ok(res, { ok: true, log: r.stdout, models, glb: kind === 'export' ? `public/assets/models/${name}.glb` : null });
      }
      if ((m = sub.match(/^\/voxa\/([a-z][a-z0-9_]{0,23})$/)) && req.method === 'DELETE') {
        const name = m[1];
        for (const suffix of ['.voxaproject', '.model.json', '-preview.png']) {
          const f = path.join(project.path, 'voxa', name + suffix);
          if (fs.existsSync(f)) fs.rmSync(f, { force: true });
        }
        return ok(res, { ok: true, models: scanVoxa(project.path) });
      }

      /* ---------- 运行命令 ---------- */
      if (req.method === 'POST' && sub === '/run') {
        const b = await readBody(req);
        const action = b.action;
        let job = null;
        const bp = (args) => boxplayArgs(args);
        if (action === 'install') {
          const s = bp(['sdk', 'box3']);
          job = startJob(project.id, action, [
            { label: '安装 BoxPlay 依赖', cmd: s.cmd, args: s.args, cwd: project.path },
            npmStep('npm install（内嵌 npm）', ['install', '--no-audit', '--no-fund'], project.path),
          ]);
        } else if (action === 'build') {
          const c1 = bp(['check', 'dist']);
          job = startJob(project.id, action, [
            npmStep('构建（npm run build）', ['run', 'build'], project.path),
            { label: '检查构建（boxplay check dist）', cmd: c1.cmd, args: c1.args, cwd: project.path, stopOnError: false },
          ]);
        } else if (action === 'check') {
          const cArgs = ['check', 'dist'];
          if (b.online) cArgs.push('--online');
          if (b.notes && String(b.notes).trim()) cArgs.push('--notes', String(b.notes).trim().slice(0, 500));
          const c1 = bp(cArgs);
          job = startJob(project.id, action, [{ label: 'boxplay ' + cArgs.join(' '), cmd: c1.cmd, args: c1.args, cwd: project.path }]);
        } else if (action === 'dev') {
          const dArgs = ['dev', 'dist'];
          const WITH_OK = new Set(['user', 'storage', 'leaderboards', 'multiplayer']);
          const withs = Array.isArray(b.with) ? b.with.map((x) => String(x)).filter((x) => WITH_OK.has(x)) : [];
          if (withs.length) dArgs.push('--with', [...new Set(withs)].join(','));
          const players = Number(b.players);
          if (Number.isInteger(players) && players >= 1 && players <= 8 && players !== 1) dArgs.push('--players', String(players));
          if (b.scene && /^[A-Za-z0-9_][A-Za-z0-9_./-]{0,79}$/.test(String(b.scene)) && !String(b.scene).includes('..')) dArgs.push('--scene', String(b.scene));
          if (b.noInspector) dArgs.push('--no-inspector');
          const c1 = bp(dArgs);
          const devSteps = [];
          // dist 还没构建过（新项目 / 刚导入的 .boxproject）→ 先自动构建再起预览，避免「预览一片空白」
          if (!fs.existsSync(path.join(project.path, 'dist', 'index.html')) && fs.existsSync(path.join(project.path, 'package.json'))) {
            devSteps.push(npmStep('构建（npm run build）', ['run', 'build'], project.path));
          }
          devSteps.push({ label: 'boxplay ' + dArgs.join(' '), cmd: c1.cmd, args: c1.args, cwd: project.path, longRunning: true });
          job = startJob(project.id, action, devSteps);
        } else if (action === 'upload') {
          const uArgs = ['upload', 'dist'];
          if (b.publish) uArgs.push('--publish');
          if (b.notes && String(b.notes).trim()) uArgs.push('--notes', String(b.notes).trim().slice(0, 500));
          const c1 = bp(uArgs);
          job = startJob(project.id, action, [{ label: 'boxplay ' + uArgs.join(' '), cmd: c1.cmd, args: c1.args, cwd: project.path }]);
        } else if (action === 'inspect') {
          const c1 = bp(['inspect']);
          job = startJob(project.id, action, [{ label: 'boxplay inspect', cmd: c1.cmd, args: c1.args, cwd: project.path }]);
        } else if (action === 'check-update') {
          const c1 = bp(['check-update']);
          job = startJob(project.id, action, [{ label: 'boxplay check-update', cmd: c1.cmd, args: c1.args, cwd: project.path, stopOnError: false }]);
        } else if (action === 'doctor') {
          const c1 = bp(b.online ? ['doctor', '--online'] : ['doctor']);
          job = startJob(project.id, action, [{ label: b.online ? 'boxplay doctor --online' : 'boxplay doctor', cmd: c1.cmd, args: c1.args, cwd: project.path, stopOnError: false }]);
        } else if (action === 'sdk' || action === 'sdk-box3') {
          const c1 = bp(action === 'sdk-box3' ? ['sdk', 'box3'] : ['sdk']);
          job = startJob(project.id, action, [{ label: 'boxplay ' + (action === 'sdk-box3' ? 'sdk box3' : 'sdk'), cmd: c1.cmd, args: c1.args, cwd: project.path }]);
        } else if (action === 'delivery' || action === 'delivery-rotate' || action === 'delivery-revoke') {
          const dArgs = action === 'delivery' ? ['delivery'] : (action === 'delivery-rotate' ? ['delivery', 'rotate'] : ['delivery', 'revoke']);
          const c1 = bp(dArgs);
          job = startJob(project.id, action, [{ label: 'boxplay ' + dArgs.join(' '), cmd: c1.cmd, args: c1.args, cwd: project.path, stopOnError: false }]);
        } else if (action === 'link') {
          const wid = cleanWorkId(b.workId);
          if (!wid) return fail(res, 400, '作品 ID 格式不对');
          const c1 = bp(['link', wid]);
          job = startJob(project.id, action, [{ label: 'boxplay link ' + wid, cmd: c1.cmd, args: c1.args, cwd: project.path }]);
        } else if (action === 'cover') {
          const cArgs = ['cover'];
          const title = String(b.title || '').trim().slice(0, 80);
          if (title) cArgs.push(title);
          if (b.description && String(b.description).trim()) cArgs.push('--description', String(b.description).trim().slice(0, 600));
          if (b.content && String(b.content).trim()) {
            const cf = path.resolve(String(b.content));
            if (!fs.existsSync(cf)) return fail(res, 400, '素材说明文件不存在：' + cf);
            cArgs.push('--content', cf);
          }
          const refs = (Array.isArray(b.refs) ? b.refs : []).map((x) => String(x)).filter(Boolean).slice(0, 3).map((x) => path.resolve(x)).filter((x) => fs.existsSync(x));
          for (const rf of refs) cArgs.push('--ref', rf);
          if (b.dimension === '2d' || b.dimension === '3d') cArgs.push('--dimension', b.dimension);
          let outRel = String(b.out || '').trim() || 'public/boxplay-cover.webp';
          outRel = outRel.replace(/\\/g, '/').replace(/^\/+/, '');
          if (outRel.includes('..')) return fail(res, 400, '封面输出路径不合法');
          const outAbs = path.resolve(project.path, outRel);
          if (!outAbs.startsWith(path.resolve(project.path) + path.sep)) return fail(res, 400, '封面输出路径必须在项目目录内');
          cArgs.push('--out', outAbs);
          const c1 = bp(cArgs);
          job = startJob(project.id, action, [{ label: 'boxplay cover', cmd: c1.cmd, args: c1.args, cwd: project.path }]);
        } else if (action === 'assets-add') {
          const id = String(b.id || '').trim();
          if (!/^[A-Za-z0-9_-]{4,80}$/.test(id)) return fail(res, 400, '素材 ID 不合法');
          let outRel = String(b.out || '').trim() || ('public/assets/models/' + (String(b.label || 'model').replace(/[^\w.-]/g, '_').slice(0, 40) || 'model') + '.glb');
          outRel = outRel.replace(/\\/g, '/').replace(/^\/+/, '');
          if (outRel.includes('..') || !/^[\w./-]{1,200}$/.test(outRel)) return fail(res, 400, '素材输出路径不合法');
          const outAbs = path.resolve(project.path, outRel);
          if (!outAbs.startsWith(path.resolve(project.path) + path.sep)) return fail(res, 400, '素材输出路径必须在项目目录内');
          const c1 = bp(['assets', 'add', id, '--out', outAbs]);
          job = startJob(project.id, action, [{ label: 'boxplay assets add ' + id.slice(0, 12), cmd: c1.cmd, args: c1.args, cwd: project.path }]);
        } else if (action === 'vite-dev') {
          job = startJob(project.id, action, [npmStep('vite dev', ['run', 'dev', '--', '--host', '127.0.0.1'], project.path, { longRunning: true })]);
        } else if (action === 'voxa-preview') {
          const name = String(b.name || '');
          if (!/^[a-z][a-z0-9_]{0,23}$/.test(name)) return fail(res, 400, '非法模型名');
          const c1 = bp(['voxa', 'preview', name]);
          job = startJob(project.id, action, [{ label: 'voxa preview ' + name, cmd: c1.cmd, args: c1.args, cwd: project.path }]);
        } else if (action === 'voxa-export') {
          const name = String(b.name || '');
          if (!/^[a-z][a-z0-9_]{0,23}$/.test(name)) return fail(res, 400, '非法模型名');
          const c1 = bp(['voxa', 'export', name, '--glb', 'public/assets/models/' + name + '.glb']);
          job = startJob(project.id, action, [{ label: 'voxa export ' + name, cmd: c1.cmd, args: c1.args, cwd: project.path }]);
        } else if (action === 'voxa-upload') {
          const name = String(b.name || '');
          if (!/^[a-z][a-z0-9_]{0,23}$/.test(name)) return fail(res, 400, '非法模型名');
          const c1 = bp(['voxa', 'upload', name]);
          job = startJob(project.id, action, [{ label: 'voxa upload ' + name, cmd: c1.cmd, args: c1.args, cwd: project.path }]);
        }
        if (!job) return fail(res, 400, '未知操作: ' + action);
        return ok(res, { jobId: job.id });
      }
      return fail(res, 404, '未知 API: ' + sub);
    }

    if ((m = p.match(/^\/api\/jobs\/([a-z0-9-]+)(\/stop)?$/))) {
      const job = jobs.get(m[1]);
      if (!job) return fail(res, 404, '任务不存在');
      if (m[2] && req.method === 'POST') {
        job.stopped = true;
        try { job.proc && job.proc.kill('SIGTERM'); } catch { /* ignore */ }
        if (!job.proc) { job.status = 'stopped'; job.endedAt = Date.now(); }
        return ok(res, { ok: true });
      }
      return ok(res, jobView(job));
    }

    /* ---------------- 1.9.0：应用内更新 ---------------- */
    if (req.method === 'GET' && p === '/api/app/update/check') {
      try { return ok(res, await appUpdateCheck(/[?&]force=1/.test(req.url))); }
      catch (e) { return fail(res, 500, '检查更新失败：' + ((e && e.message) || e)); }
    }
    if (req.method === 'GET' && p === '/api/app/update/status') {
      return ok(res, appUpdateState());
    }
    if (req.method === 'POST' && p === '/api/app/update/download') {
      try { return ok(res, await appUpdateDownload()); }
      catch (e) { return fail(res, 500, (e && e.message) || String(e)); }
    }
    if (req.method === 'POST' && p === '/api/app/update/install') {
      try { return ok(res, await appUpdateInstall()); }
      catch (e) { return fail(res, 500, (e && e.message) || String(e)); }
    }

    if (req.method === 'POST' && p === '/api/open-url') {
      const b = await readBody(req);
      if (!/^https?:\/\//.test(String(b.url || ''))) return fail(res, 400, '非法 URL');
      openExternal(String(b.url));
      return ok(res, { ok: true });
    }

    return fail(res, 404, 'Not found');
  } catch (e) {
    try { fail(res, 500, e && e.message ? e.message : String(e)); } catch { /* ignore */ }
  }
});

/* ============================ 1.7.0 新增：系统信息 / 搜索 / 统计 / 备份 ============================ */

function systemInfoPayload() {
  const cfg = loadConfig();
  let wsSize = 0;
  try { wsSize = dirFileSize(cfg.workspace); } catch { /* ignore */ }
  const cpus = os.cpus() || [];
  const mem = process.memoryUsage();
  return {
    app: { name: 'Box3 Studio', version: APP_VERSION, repo: REPO_URL, site: SITE_URL },
    os: { platform: process.platform, release: os.release(), arch: process.arch },
    cpu: { model: (cpus[0] || {}).model || '', cores: cpus.length },
    mem: { total: os.totalmem(), free: os.freemem(), rss: mem.rss, heapUsed: mem.heapUsed },
    uptime: { process: Math.floor(process.uptime()), system: Math.floor(os.uptime()) },
    runtime: {
      node: process.versions.node, electron: process.versions.electron || '', v8: process.versions.v8,
      chrome: process.versions.chrome || '', builtin: !!process.versions.electron,
      npmEmbedded: fs.existsSync(BUNDLED_NPM_CLI), boxplayEmbedded: fs.existsSync(BUNDLED_BOXPLAY),
    },
    paths: { workspace: cfg.workspace, config: CONFIG_DIR, home: HOME },
    workspaceBytes: wsSize,
    projects: cfg.projects.length,
    now: Date.now(),
  };
}

function listTemplates() {
  const out = [];
  try {
    for (const e of fs.readdirSync(TEMPLATE_DIR, { withFileTypes: true })) {
      if (!e.isDirectory()) continue;
      let meta = {};
      try { meta = JSON.parse(fs.readFileSync(path.join(TEMPLATE_DIR, e.name, 'template.json'), 'utf8')); } catch { /* 无 template.json */ }
      if (!meta.title) meta.title = e.name === 'box3-starter' ? 'React + TypeScript（默认）' : e.name;
      if (!meta.desc) meta.desc = e.name === 'box3-starter' ? 'React 19 + Vite + TypeScript，带示例场景与完整方块清单' : '';
      out.push({ id: e.name, title: meta.title, desc: meta.desc, tags: Array.isArray(meta.tags) ? meta.tags : [] });
    }
  } catch { /* ignore */ }
  // 默认模板排最前
  out.sort((a, b) => (a.id === 'box3-starter' ? -1 : b.id === 'box3-starter' ? 1 : a.id.localeCompare(b.id)));
  return out;
}

function walkProjectStats(root) {
  let files = 0, bytes = 0; const byExt = {};
  const walk = (dir, depth) => {
    if (depth > 8) return;
    let ents = [];
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      if (e.name === 'node_modules' || e.name === '.git' || e.name === 'dist' || e.name === '.cache') continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { walk(full, depth + 1); continue; }
      let st; try { st = fs.statSync(full); } catch { continue; }
      files++; bytes += st.size;
      const ext = path.extname(e.name).toLowerCase() || '其他';
      byExt[ext] = (byExt[ext] || 0) + st.size;
    }
  };
  walk(root, 0);
  return { files, bytes, byExt };
}

function projectStats(project) {
  const sum = projectSummary(project);
  const ws = walkProjectStats(project.path);
  const st = { kind: sum.kind, files: ws.files, bytes: ws.bytes, byExt: ws.byExt, scenes: 0, voxa: 0, scripts: 0, scriptLines: 0, audios: 0, images: 0, models: 0 };
  const countFiles = (rel, re) => { try { return fs.readdirSync(path.join(project.path, rel)).filter((f) => re.test(f)).length; } catch { return 0; } };
  const countDirs = (rel) => { try { return fs.readdirSync(path.join(project.path, rel), { withFileTypes: true }).filter((e) => e.isDirectory()).length; } catch { return 0; } };
  st.scripts = countFiles('assets/scripts/client', /\.js$/i) + countFiles('assets/scripts/server', /\.js$/i) + countFiles('assets/scripts/other', /\.js$/i);
  st.audios = countFiles('public/audios', /.+/);
  st.images = countFiles('public/images', /.+/);
  st.models = Math.max(countDirs('public/models'), countFiles('public', /\.(glb|gltf|bin)$/i));
  if (sum.kind === 'map') {
    let lines = 0;
    const walkJs = (dir) => {
      let ents = []; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of ents) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) walkJs(full);
        else if (/\.js$/i.test(e.name)) { try { lines += fs.readFileSync(full, 'utf8').split(/\r?\n/).length; } catch { /* ignore */ } }
      }
    };
    walkJs(path.join(project.path, 'assets', 'scripts'));
    st.scriptLines = lines;
    st.voxels = (sum.map && sum.map.voxels) || 0;
    st.distinct = (sum.map && sum.map.distinct) || 0;
    st.shape = (sum.map && sum.map.shape) || null;
  } else {
    try { st.scenes = scanScenes(project.path).length; } catch { st.scenes = 0; }
    try { st.voxa = scanVoxa(project.path).length; } catch { st.voxa = 0; }
  }
  return st;
}

function copyProjectTree(src, dst, skip) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (skip && skip.has(e.name)) continue;
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) copyProjectTree(s, d, skip);
    else if (e.isFile()) fs.copyFileSync(s, d);
  }
}

function listBackups() {
  const dir = path.join(CONFIG_DIR, 'backups');
  let backups = [];
  try {
    backups = fs.readdirSync(dir).filter((f) => f.endsWith('.zip'))
      .map((f) => { const st = fs.statSync(path.join(dir, f)); return { file: f, size: st.size, at: st.mtimeMs }; })
      .sort((a, b) => b.at - a.at);
  } catch { /* 尚无备份 */ }
  return { dir, backups };
}

function backupProject(project) {
  const dir = path.join(CONFIG_DIR, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  const sum = projectSummary(project);
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
  const safeTitle = (safeFileName(sum.title) || 'project').replace(/\s+/g, '_');
  const out = path.join(dir, `${safeTitle}-${stamp}.zip`);
  const tarBin = IS_WIN ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  const relName = path.basename(project.path);
  const args = ['-a', '-c', '-f', out, '--exclude', 'node_modules', '--exclude', 'dist', '--exclude', '.git', '-C', path.dirname(project.path), relName];
  const r = spawnSync(tarBin, args, { timeout: 240000, encoding: 'utf8' });
  if (r.status !== 0 || !fs.existsSync(out)) {
    const msg = String((r.stderr || r.stdout || r.error || '') + '').trim().split(/\r?\n/).pop() || ('tar 退出码 ' + r.status);
    try { fs.rmSync(out, { force: true }); } catch { /* ignore */ }
    return { ok: false, error: '备份失败：' + msg };
  }
  // 只保留最近 12 份
  try {
    const all = fs.readdirSync(dir).filter((f) => f.endsWith('.zip')).map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t);
    for (const x of all.slice(12)) fs.rmSync(path.join(dir, x.f), { force: true });
  } catch { /* ignore */ }
  pushEvent('backup', `备份「${sum.title}」→ ${path.basename(out)}`, { projectId: project.id });
  return { ok: true, file: out, name: path.basename(out), size: fs.statSync(out).size };
}

/** 全局搜索：项目名 + 代码/配置行（可限定 projectId）；返回 { results, query } */
function globalSearch(rawQ, projectId, limit = 90) {
  const q = String(rawQ || '').trim().toLowerCase();
  if (!q) return { query: '', results: [] };
  const out = [];
  const cfg = loadConfig();
  for (const p0 of cfg.projects) {
    let sum; try { sum = projectSummary(p0); } catch { continue; }
    if (!projectId && String(sum.title || sum.name || '').toLowerCase().includes(q)) {
      out.push({ type: 'project', projectId: sum.id, title: sum.title, kind: sum.kind, sub: sum.kind === 'map' ? '神岛地图' : 'Box3 工程' });
    }
  }
  const targets = projectId ? cfg.projects.filter((x) => { try { return projectSummary(x).id === projectId; } catch { return false; } }) : cfg.projects;
  const FILE_RE = /\.(js|mjs|cjs|ts|tsx|jsx|json|css|html|md|txt|yml|yaml)$/i;
  const DIRS = ['assets/scripts', 'src', 'config', 'map'];
  let scanned = 0;
  for (const p0 of targets) {
    if (out.length >= limit) break;
    let sum; try { sum = projectSummary(p0); } catch { continue; }
    const root = p0.path;
    const walk = (dir, depth) => {
      if (depth > 4 || scanned > 1800 || out.length >= limit) return;
      let ents = []; try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const e of ents) {
        if (scanned > 1800 || out.length >= limit) return;
        if (e.name.startsWith('.') || e.name === 'node_modules' || e.name === 'dist') continue;
        const full = path.join(dir, e.name);
        if (e.isDirectory()) { walk(full, depth + 1); continue; }
        if (!FILE_RE.test(e.name)) continue;
        let st; try { st = fs.statSync(full); } catch { continue; }
        if (st.size > 1.2 * 1024 * 1024) continue;
        scanned++;
        const rel = path.relative(root, full).split(path.sep).join('/');
        if (e.name.toLowerCase().includes(q)) out.push({ type: 'file', projectId: sum.id, projectTitle: sum.title, title: rel, kind: sum.kind, sub: '文件名命中' });
        let txt; try { txt = fs.readFileSync(full, 'utf8'); } catch { continue; }
        if (!txt.toLowerCase().includes(q)) continue;
        const lines = txt.split(/\r?\n/);
        for (let i = 0; i < lines.length && out.length < limit; i++) {
          if (lines[i].toLowerCase().includes(q)) {
            out.push({ type: 'line', projectId: sum.id, projectTitle: sum.title, title: rel + ':' + (i + 1), kind: sum.kind, sub: lines[i].trim().slice(0, 140), line: i + 1 });
          }
        }
      }
    };
    for (const d of DIRS) walk(path.join(root, d), 0);
  }
  return { query: q, results: out.slice(0, limit) };
}

function runCapture(cmd, args, cwd, timeoutMs) {
  return new Promise((resolve) => {
    execFile(cmd, args, { cwd, env: childEnv(), timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ code: err ? (err.code ?? 1) : 0, stdout: stdout || '', stderr: stderr || (err ? err.message : '') });
    });
  });
}

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[Box3 Studio] http://127.0.0.1:${PORT}`);
  console.log(`[Box3 Studio] preview proxy: http://127.0.0.1:${PREVIEW_PORT}`);
  console.log(`[Box3 Studio] workspace: ${loadConfig().workspace}`);
  console.log(`[Box3 Studio] boxplay: ${findBoxplay().embedded ? '内嵌 ' + BUNDLED_BOXPLAY : findBoxplay().cmd}`);
});

/* 1.11.0：父进程（Electron 主进程）异常退出后自动收尾，避免旧版后台服务成为孤儿进程长期占用端口 */
if (process.env.BOX3_PARENT_PID) {
  const ppid = Number(process.env.BOX3_PARENT_PID) || 0;
  if (ppid > 0) setInterval(() => { try { process.kill(ppid, 0); } catch { process.exit(0); } }, 2000);
}