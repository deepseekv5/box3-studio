// 构建 vendor 资源：CodeMirror 包 + three.js + 官方方块数据/贴图
// 运行：node scripts/build-vendor.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUB = path.join(ROOT, 'public');
const VENDOR = path.join(PUB, 'vendor');
const DATA = path.join(PUB, 'data');
fs.mkdirSync(path.join(VENDOR, 'three-addons', 'controls'), { recursive: true });
fs.mkdirSync(DATA, { recursive: true });

// 1) CodeMirror bundle
const esbuild = path.join(ROOT, 'node_modules', '.bin', 'esbuild');
execFileSync(esbuild, [
  path.join(ROOT, 'scripts', 'vendor-entry.js'),
  '--bundle', '--format=iife', '--global-name=Box3CM', '--minify',
  `--outfile=${path.join(VENDOR, 'codemirror.bundle.js')}`,
], { stdio: 'inherit' });

// 2) three.js
const THREE = path.join(ROOT, 'node_modules', 'three');
for (const f of ['three.module.js', 'three.core.js']) {
  fs.copyFileSync(path.join(THREE, 'build', f), path.join(VENDOR, f));
}
fs.copyFileSync(
  path.join(THREE, 'examples', 'jsm', 'controls', 'OrbitControls.js'),
  path.join(VENDOR, 'three-addons', 'controls', 'OrbitControls.js'),
);

// 3) 官方方块数据 + 贴图（来自 @boxplay/box3）
const candidates = [
  process.env.BOX3_PKG,
  path.join(ROOT, 'node_modules', '@boxplay', 'box3'),
  '/Users/zeroneil/Doubao/chats/2026-12-27/new-chat/long-march-boxplay/node_modules/@boxplay/box3',
].filter(Boolean);
const box3 = candidates.find((p) => fs.existsSync(path.join(p, 'types', 'lib', 'box3-style', 'block-data.json')));
if (!box3) throw new Error('找不到 @boxplay/box3 包，可用 BOX3_PKG 环境变量指定路径');
fs.copyFileSync(
  path.join(box3, 'types', 'lib', 'box3-style', 'block-data.json'),
  path.join(DATA, 'blocks.json'),
);
for (const f of ['color.png', 'bump.png', 'surface.png', 'emissive.png', 'water.png']) {
  fs.copyFileSync(path.join(box3, 'assets', f), path.join(DATA, f));
}
console.log('vendor built:', VENDOR, DATA);