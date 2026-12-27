#!/usr/bin/env node
// Box3 Studio · 发布前自检：版本一致性 / 语法 / JSON / 模板 / 官网链接 / 工作流
// 运行：node scripts/verify.mjs   （CI 与 release 工作流会先跑它）
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const errors = [];
const warnings = [];
let checks = 0;
const ok = (cond, msg) => { checks++; if (!cond) errors.push(msg); return !!cond; };
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

/* 1. 版本一致性 */
const pkg = JSON.parse(read('package.json'));
const lock = JSON.parse(read('package-lock.json'));
const serverSrc = read('server.mjs');
const mVer = serverSrc.match(/const APP_VERSION = '([^']+)'/);
const version = pkg.version;
ok(!!version, 'package.json 缺少 version');
ok(lock.version === version, `package-lock.json version=${lock.version} 与 package.json=${version} 不一致`);
ok(lock.packages && lock.packages[''] && lock.packages[''].version === version, 'package-lock.json packages[""].version 不一致');
ok(mVer && mVer[1] === version, `server.mjs APP_VERSION=${mVer && mVer[1]} 与 ${version} 不一致`);
console.log(`[verify] version = ${version}`);

/* 2. 语法检查 */
const syntaxTargets = ['server.mjs'];
for (const dir of ['public/js', 'public/kernel/js', 'scripts']) {
  if (!fs.existsSync(path.join(ROOT, dir))) continue;
  for (const f of fs.readdirSync(path.join(ROOT, dir))) {
    if (f.endsWith('.js') || f.endsWith('.mjs')) syntaxTargets.push(`${dir}/${f}`);
  }
}
for (const f of ['public/play/play-boot.js', 'win/main.js']) if (fs.existsSync(path.join(ROOT, f))) syntaxTargets.push(f);
for (const f of syntaxTargets) {
  const r = spawnSync(process.execPath, ['--check', path.join(ROOT, f)], { encoding: 'utf8' });
  ok(r.status === 0, `语法错误 ${f}: ${(r.stderr || '').split('\n').slice(0, 3).join(' ')}`);
}
console.log(`[verify] syntax checked: ${syntaxTargets.length} files`);

/* 3. JSON 有效性 */
const jsonTargets = ['package.json', 'package-lock.json'];
for (const tpl of fs.existsSync(path.join(ROOT, 'templates')) ? fs.readdirSync(path.join(ROOT, 'templates')) : []) {
  const f = `templates/${tpl}/template.json`;
  if (fs.existsSync(path.join(ROOT, f))) jsonTargets.push(f);
  const tplDir = path.join(ROOT, 'templates', tpl);
  if (fs.statSync(tplDir).isDirectory()) {
    ok(fs.readdirSync(tplDir).some((x) => x.endsWith('.tmpl') || x === 'index.html'), `模板 ${tpl} 缺少 package.json.tmpl / index.html`);
  }
}
for (const f of jsonTargets) {
  try { JSON.parse(read(f)); checks++; } catch (e) { errors.push(`JSON 解析失败 ${f}: ${e.message}`); }
}

/* 4. 关键文件存在性 */
for (const f of [
  'public/index.html', 'public/styles.css', 'public/js/app.js', 'public/js/studio.js', 'public/js/boxplay.js', 'public/js/icons.js',
  'public/play/index.html', 'public/play/play.css', 'public/play/play-boot.js',
  'win/main.js', 'scripts/build-win.mjs', 'README.md',
  '.github/workflows/ci.yml', '.github/workflows/pages.yml', '.github/workflows/release.yml',
  'docs/index.html', 'docs/.nojekyll',
]) ok(fs.existsSync(path.join(ROOT, f)), `缺少文件 ${f}`);

/* 5. 官网与 docs 同步检查 */
const docsSite = read('docs/index.html');
const sitePath = path.join(ROOT, '..', 'box3-studio-website', 'index.html');
if (fs.existsSync(sitePath)) ok(fs.readFileSync(sitePath, 'utf8') === docsSite, 'box3-studio-website/index.html 与 docs/index.html 不一致（部署前需要同步）');
for (const f of [`Box3-Studio-${version}-macOS.zip`, `Box3-Studio-${version}-Windows-x64.zip`]) {
  ok(docsSite.includes(f), `官网下载链接未指向 ${f}`);
}
ok(docsSite.includes(`v${version}`), `官网未出现版本号 v${version}`);

/* 5b. 1.11.0：多源更新检测清单 docs/latest.json 必须与 package.json 版本一致 */
try {
  const latest = JSON.parse(read('docs/latest.json'));
  ok(latest.version === version, `docs/latest.json version=${latest.version} 与 ${version} 不一致`);
  ok(latest.tag === `v${version}`, `docs/latest.json tag=${latest.tag} 应为 v${version}`);
  const names = (latest.assets || []).map((a) => (typeof a === 'string' ? a : a && a.name));
  ok(names.includes(`Box3-Studio-${version}-macOS.zip`), `docs/latest.json 缺少 macOS 安装包 Box3-Studio-${version}-macOS.zip`);
  ok(names.includes(`Box3-Studio-${version}-Windows-x64.zip`), `docs/latest.json 缺少 Windows 安装包 Box3-Studio-${version}-Windows-x64.zip`);
  ok(String(latest.releaseUrl || '').includes(`/releases/tag/v${version}`), `docs/latest.json releaseUrl 未指向 v${version}`);
  ok(String(latest.notes || '').trim().length > 20, 'docs/latest.json 缺少更新说明 notes');
} catch (e) {
  ok(false, `docs/latest.json 读取或解析失败：${e.message}`);
}

/* 6. 前端引用检查：studio.js 的图标名必须存在于 index.html sprite 中 */
const html = read('public/index.html');
const sprite = new Set([...html.matchAll(/symbol id="i-([a-z0-9-]+)"/g)].map((m) => m[1]));
const studioSrc = read('public/js/studio.js');
for (const m of studioSrc.matchAll(/icon\('([a-z0-9-]+)'/g)) {
  ok(sprite.has(m[1]), `studio.js 使用了不存在的图标 #i-${m[1]}`);
}

const report = `[verify] ${checks} checks, ${errors.length} errors, ${warnings.length} warnings`;
if (errors.length) {
  console.error(report);
  for (const e of errors) console.error('  ✗ ' + e);
  process.exit(1);
}
console.log(report + ' ✓');