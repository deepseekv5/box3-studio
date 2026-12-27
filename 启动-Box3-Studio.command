#!/bin/zsh
# 双击即可打开 Box3 Studio
cd "$(dirname "$0")"
if [ ! -d "Box3 Studio.app" ]; then
  echo "首次运行：正在构建 Box3 Studio.app …"
  ./scripts/build-app.sh
fi
open "Box3 Studio.app"