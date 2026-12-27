#!/usr/bin/env node
// 组装 Windows x64 安装包（免 Node / 免 npm：Electron 内置 Node + 内嵌 vendor/npm + 内嵌 BoxPlay CLI）
// 用法：node scripts/build-win.mjs [输出 zip 路径]
// 依赖：.cache/electron-v<ver>-win32-x64.zip（没有会从 npmmirror / GitHub 下载），系统自带 tar（bsdtar 解 zip）
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EV = process.env.BOX3_ELECTRON_VER || '44.13.3';
const CACHE = process.env.BOX3_ELECTRON_CACHE || path.join(ROOT, '.cache');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const VER = pkg.version;
const OUT = path.resolve(process.argv[2] || path.join(ROOT, '..', `Box3-Studio-${VER}-Windows-x64.zip`));
const ZIP = path.join(CACHE, `electron-v${EV}-win32-x64.zip`);
const URLS = [
  `https://npmmirror.com/mirrors/electron/${EV}/electron-v${EV}-win32-x64.zip`,
  `https://github.com/electron/electron/releases/download/v${EV}/electron-v${EV}-win32-x64.zip`,
];

const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { stdio: 'inherit', ...opts });

async function download(url, dest) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = dest + '.part';
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(tmp));
  fs.renameSync(tmp, dest);
}

function copyTree(src, dst, filter = null) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (e.name === '.DS_Store') continue;
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (filter && !filter(s, e)) continue;
    if (e.isDirectory()) copyTree(s, d, filter);
    else if (e.isFile()) fs.copyFileSync(s, d);
  }
}

function zipDir(cwdDir, outZip, folderName) {
  try { fs.rmSync(outZip, { force: true }); } catch { /* ignore */ }
  fs.mkdirSync(path.dirname(outZip), { recursive: true });
  if (process.platform === 'win32') {
    const seven = ['C:\\Program Files\\7-Zip\\7z.exe', 'C:\\Program Files (x86)\\7-Zip\\7z.exe'].find((f) => fs.existsSync(f));
    if (seven) {
      run(seven, ['a', '-tzip', '-mx=7', '-bso0', '-bsp0', outZip, folderName], { cwd: cwdDir });
      return;
    }
    run('powershell', ['-NoProfile', '-NonInteractive', '-Command',
      `Compress-Archive -Path '${folderName}' -DestinationPath '${outZip}' -Force -CompressionLevel Optimal`], { cwd: cwdDir });
    return;
  }
  run('zip', ['-r', '-q', outZip, folderName], { cwd: cwdDir });
}

async function main() {
  if (!fs.existsSync(ZIP)) {
    console.log(`==> 下载 Electron v${EV} (win32-x64)`);
    let ok = false, lastErr = null;
    for (const u of URLS) {
      try { await download(u, ZIP); ok = true; break; } catch (e) { lastErr = e; console.warn(`    ${u} → ${e.message}`); }
    }
    if (!ok) throw lastErr || new Error('Electron 下载失败');
  } else {
    console.log(`==> 使用缓存 ${ZIP}`);
  }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'box3-win-'));
  try {
    const stage = path.join(tmp, 'Box3 Studio');
    fs.mkdirSync(stage, { recursive: true });
    console.log('==> 解压 Electron (win32-x64)');
    // Windows 上必须用系统自带 bsdtar（能解 zip）；Git Bash 的 GNU tar 会把 D:\ 当远程主机
    const tarExe = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
    run(tarExe, ['-xf', ZIP, '-C', stage]);

    console.log('==> 重命名主程序');
    const exeOld = path.join(stage, 'electron.exe');
    const exeNew = path.join(stage, 'Box3 Studio.exe');
    if (fs.existsSync(exeOld)) fs.renameSync(exeOld, exeNew);

    console.log('==> 组装内嵌资源（app 壳 / server.mjs / public / templates / vendor·boxplay·npm）');
    const resRoot = path.join(stage, 'resources');
    const appDir = path.join(resRoot, 'app');
    fs.rmSync(path.join(resRoot, 'default_app.asar'), { force: true });
    const appRes = path.join(appDir, 'resources');
    fs.mkdirSync(appRes, { recursive: true });
    fs.copyFileSync(path.join(ROOT, 'win', 'main.js'), path.join(appDir, 'main.js'));
    fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify({
      name: 'box3-studio', productName: 'Box3 Studio', version: VER,
      description: 'Box3 Studio — 神岛/Box3/BoxPlay 本地客户端（Chromium 内核，内置 Node + 内嵌 npm + 内嵌 BoxPlay CLI）',
      main: 'main.js', private: true,
    }, null, 2));
    copyTree(path.join(ROOT, 'public'), path.join(appRes, 'public'));
    copyTree(path.join(ROOT, 'templates'), path.join(appRes, 'templates'));
    copyTree(path.join(ROOT, 'vendor'), path.join(appRes, 'vendor'));
    fs.copyFileSync(path.join(ROOT, 'server.mjs'), path.join(appRes, 'server.mjs'));
    fs.copyFileSync(path.join(ROOT, 'package.json'), path.join(appRes, 'package.json'));
    const ico = path.join(ROOT, 'app', 'icon.ico');
    if (fs.existsSync(ico)) fs.copyFileSync(ico, path.join(appRes, 'icon.ico'));

    console.log('==> 打 zip');
    zipDir(tmp, OUT, 'Box3 Studio');
    const mb = (fs.statSync(OUT).size / 1048576).toFixed(1);
    console.log(`✔ 已生成: ${OUT} (v${VER} · ${mb} MB)`);
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

main().catch((e) => { console.error('构建失败:', e && e.message ? e.message : e); process.exit(1); });