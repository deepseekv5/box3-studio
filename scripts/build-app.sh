#!/bin/zsh
# 构建 Box3 Studio.app —— Electron / Chromium（Chrome）内核，内嵌服务端与 BoxPlay CLI
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
APP="$ROOT/Box3 Studio.app"
VERSION="$(python3 -c "import json;print(json.load(open('package.json'))['version'])")"
EV="${BOX3_ELECTRON_VER:-44.13.3}"
ARCH="$(uname -m)"
CACHE="${BOX3_ELECTRON_CACHE:-$ROOT/.cache}"
ZIP="$CACHE/electron-v$EV-darwin-$ARCH.zip"

if [ ! -f "$ZIP" ]; then
  mkdir -p "$CACHE"
  echo "==> 下载 Electron v$EV (darwin-$ARCH)"
  curl -fL --retry 2 -o "$ZIP.part" "https://npmmirror.com/mirrors/electron/$EV/electron-v$EV-darwin-$ARCH.zip"
  mv "$ZIP.part" "$ZIP"
fi

TMP="$(mktemp -d)"
unzip -q "$ZIP" -d "$TMP"
OUT="$TMP/Box3 Studio.app"
mv "$TMP/Electron.app" "$OUT"
C="$OUT/Contents"
PB=/usr/libexec/PlistBuddy

echo "==> 重命名可执行文件与 Helper"
mv "$C/MacOS/Electron" "$C/MacOS/Box3 Studio"
rename_helper() {
  local old="$1" new="$2" suffix="$3"
  local d="$C/Frameworks/$old.app"
  [ -d "$d" ] || return 0
  mv "$d" "$C/Frameworks/$new.app"
  mv "$C/Frameworks/$new.app/Contents/MacOS/$old" "$C/Frameworks/$new.app/Contents/MacOS/$new"
  local pl="$C/Frameworks/$new.app/Contents/Info.plist"
  $PB -c "Set :CFBundleExecutable $new" "$pl" >/dev/null 2>&1 || $PB -c "Add :CFBundleExecutable string $new" "$pl" >/dev/null
  $PB -c "Set :CFBundleName $new" "$pl" >/dev/null 2>&1 || $PB -c "Add :CFBundleName string $new" "$pl" >/dev/null
  $PB -c "Set :CFBundleIdentifier com.box3.studio.$suffix" "$pl" >/dev/null 2>&1 || true
}
rename_helper "Electron Helper" "Box3 Studio Helper" "helper"
rename_helper "Electron Helper (GPU)" "Box3 Studio Helper (GPU)" "helper.gpu"
rename_helper "Electron Helper (Renderer)" "Box3 Studio Helper (Renderer)" "helper.renderer"
rename_helper "Electron Helper (Plugin)" "Box3 Studio Helper (Plugin)" "helper.plugin"

echo "==> 写入 Info.plist"
PL="$C/Info.plist"
$PB -c "Set :CFBundleExecutable Box3 Studio" "$PL"
$PB -c "Set :CFBundleName Box3 Studio" "$PL"
$PB -c "Set :CFBundleDisplayName Box3 Studio" "$PL"
$PB -c "Set :CFBundleIdentifier com.box3.studio" "$PL"
$PB -c "Set :CFBundleShortVersionString $VERSION" "$PL"
$PB -c "Set :CFBundleVersion $VERSION" "$PL"
$PB -c "Set :CFBundleIconFile AppIcon.icns" "$PL"

echo "==> 组装内嵌资源（app 壳 / server.mjs / public / templates / vendor/boxplay）"
rm -f "$C/Resources/default_app.asar"
APPDIR="$C/Resources/app"
mkdir -p "$APPDIR/resources"
cp "$ROOT/win/main.js" "$APPDIR/main.js"
cat > "$APPDIR/package.json" <<EOF
{
  "name": "box3-studio",
  "productName": "Box3 Studio",
  "version": "$VERSION",
  "description": "Box3 Studio — 神岛/Box3/BoxPlay 本地客户端（Chromium 内核，内嵌 BoxPlay CLI）",
  "main": "main.js",
  "private": true
}
EOF
rsync -a --exclude 'node_modules' "$ROOT/public" "$APPDIR/resources/"
rsync -a --delete "$ROOT/templates" "$APPDIR/resources/"
rsync -a --delete "$ROOT/vendor" "$APPDIR/resources/"
cp "$ROOT/server.mjs" "$APPDIR/resources/server.mjs"
cp "$ROOT/package.json" "$APPDIR/resources/package.json"
if [ -f "$ROOT/app/icon.ico" ]; then cp "$ROOT/app/icon.ico" "$APPDIR/resources/icon.ico"; fi
if [ -f "$ROOT/app/AppIcon.icns" ]; then
  cp "$ROOT/app/AppIcon.icns" "$C/Resources/AppIcon.icns"
  cp "$ROOT/app/AppIcon.icns" "$APPDIR/resources/AppIcon.icns"
fi
rm -f "$C/Resources/electron.icns"

echo "==> ad-hoc 签名"
codesign --force --deep --sign - "$OUT" >/dev/null 2>&1 || codesign --force --deep --sign - "$OUT"

echo "==> 替换 $APP"
rm -rf "$APP"
mv "$OUT" "$APP"
xattr -dr com.apple.quarantine "$APP" 2>/dev/null || true
rm -rf "$TMP"
echo "✔ 已生成: ${APP} (v${VERSION} · Electron/Chromium)"
