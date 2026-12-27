# Box3 Studio

[![ci](https://github.com/deepseekv5/box3-studio/actions/workflows/ci.yml/badge.svg)](https://github.com/deepseekv5/box3-studio/actions/workflows/ci.yml)
[![release](https://img.shields.io/github/v/release/deepseekv5/box3-studio?label=release)](https://github.com/deepseekv5/box3-studio/releases)
[![pages](https://img.shields.io/badge/site-deepseekv5.github.io%2Fbox3--studio-8b95ff)](https://deepseekv5.github.io/box3-studio/)

> **v1.8.0 · BoxPlay 中心（CLI 全功能 + 云端接管）**：把内嵌 BoxPlay CLI 的 18 个命令全部接进 Studio —— 「云端接管」粘贴作品 ID 即新建本地工程并 `boxplay link`；`doctor / check-update / inspect / check --online` 体检；`assets search / add` 素材库搜索并一键把 VOXA 模型加进工程；`cover` AI 生成 768×1024 封面；`delivery [rotate|revoke]` GitHub / Gitee 持续交付；`import .boxproject` 导入选图；`sdk [box3]` 更新 SDK；`dev --with user,storage,leaderboards,multiplayer --players --scene --no-inspector` 云端能力预览；`setup` 一键安装 Skills / MCP；顶栏与首页新增「BoxPlay」入口与 ⌘K 命令 —— 详见 [CHANGELOG.md](CHANGELOG.md)

一个把 BoxPlay / Box3 工作流搬进桌面的 macOS 客户端（`Box3 Studio.app`）：
不用再敲终端，界面里直接 **建 Box3 项目 → 用全部官方方块搭场景 → 写代码 → 做 Vox 体素模型 → 构建 / 本地预览 / 上传**。

![icon](app/AppIcon-1024.png)

## 怎么打开

- 双击 `box3-studio/Box3 Studio.app`（也可以把它拖进「应用程序」文件夹，自包含，不依赖本目录）
- 或者双击 `启动-Box3-Studio.command`

App 启动时会自动拉起内置的本地服务（`node server.mjs`，端口 `127.0.0.1:43610`）并加载界面；退出 App 时会自动关闭它启动的服务。
需要本机有 Node.js（≥ 18）与已登录的 `boxplay` CLI。

## 四个视图

| 视图 | 能做什么 |
| --- | --- |
| **首页** | 新建 Box3 项目（自动写入 Vite + React + `@boxplay/box3` 模板并执行 `boxplay sdk box3` + `npm install`）；打开已有项目文件夹 |
| **方块搭建** | 左侧 384 种官方方块（分类 / 搜索 / 6 面贴图缩略图）。左键放置、右键擦除、`R` 旋转、`1–5` 切换 放置/擦除/涂色/吸取/框选、`⌘Z`/`⇧⌘Z` 撤销重做。场景设置（名称、出生点、朝向、时间、视距）、搭建统计、`⌘S` 或自动防抖保存，直接写回 `src/scenes/*.scene.json` 的 `BlockLayout`（相邻体素自动合并为 region） |
| **代码** | 内嵌 CodeMirror 6 编辑器：文件树、多标签、TypeScript/TSX/JSON/CSS/HTML/Markdown 语法高亮、`⌘S` 保存、新建文件/文件夹 |
| **Vox 模型** | 内嵌体素模型编辑器（voxa）：3D 里放/擦/涂/吸体素，部件（可改尺寸）、调色板、`.vox` 导入；「保存并构建」写出 `voxa/<name>.model.json` 并调用 `boxplay voxa build` 生成 `.voxaproject`；还能「生成预览」（`voxa preview`）、「导出 GLB」（`voxa export` → `public/assets/models/<name>.glb`）、「上传模型」（`voxa upload`） |

顶栏右侧三个按钮：

- **构建**：`npm run build` + `boxplay check dist`
- **预览**：`boxplay dev dist`，在客户端内嵌浮层里直接试玩（内置反代绕开 dev server 的 `frame-ancestors none`），也可一键「浏览器打开」
- **上传**：`boxplay upload dist`（未构建会先提醒构建）

底部是可折叠的「命令输出」抽屉，所有命令实时日志、运行状态都在这里。

## 目录结构

```
box3-studio/
├── Box3 Studio.app          # 原生壳（WKWebView）+ 内嵌的 server/public/templates
├── app/                     # Swift 源码 main.swift、Info.plist、图标
├── public/                  # 前端（原生 ES Modules + Three.js + CodeMirror 6）
│   ├── index.html / styles.css
│   ├── js/  api.js blocks.js builder.js code.js voxa.js app.js
│   ├── data/ blocks.json + 官方方块贴图集
│   └── vendor/ three、codemirror 打包产物
├── templates/box3-starter/  # 新建项目模板（Vite + React + TS + @boxplay/box3）
├── scripts/
│   ├── build-vendor.mjs     # 从 @boxplay/box3 提取方块数据/贴图 + 打包 three/codemirror
│   └── build-app.sh         # 编译 Box3 Studio.app
├── server.mjs               # 本地服务：项目/文件/场景/voxa/命令任务/预览反代
├── projects/                # 默认示例项目（「测试小岛」）
└── 启动-Box3-Studio.command
```

## 本地服务（`server.mjs`）

- 配置：`~/.box3-studio/config.json`（项目列表 + 默认工作区，默认 `~/Documents/Box3Projects`，可用 `BOX3_STUDIO_WORKSPACE` 覆盖）
- 端口：主服务 `43610`（`BOX3_STUDIO_PORT`），预览反代 `43611`（`BOX3_STUDIO_PREVIEW_PORT`）
- 主要接口：
  - `GET /api/config`、`POST /api/projects/create|open`、`GET /api/projects/:id`、`POST /api/projects/:id/close`
  - `GET/PUT/POST/DELETE /api/projects/:id/file?path=`、`POST .../mkdir`、`GET .../raw?path=`
  - `GET/POST/PUT/DELETE /api/projects/:id/scene`、`GET .../scene?file=`
  - `GET .../voxa`、`GET .../voxa/:name/source`、`POST .../voxa/:name`（写 `.model.json` + `voxa build`）、`POST .../voxa/:name/preview|export`、`DELETE .../voxa/:name`
  - `POST .../run` `{action: install|build|check|dev|upload|vite-dev|voxa-preview|voxa-export|voxa-upload}` → `{jobId}`；`GET /api/jobs/:id`、`POST /api/jobs/:id/stop`
  - `POST /api/open-url`、`POST /api/dialog/pick-folder|pick-file|pick-vox`

## 重新构建

```zsh
cd box3-studio
npm install                      # three / codemirror / esbuild
npm run vendor                   # 重新生成 public/vendor 与 public/data（升级 @boxplay/box3 后跑）
./scripts/build-app.sh           # 重新编译 Box3 Studio.app
```

## 说明 / 已知限制

- 方块搭建视图是自己用 Three.js 画的近似渲染（按官方 6 面贴图集、不做相邻面剔除），用于快速搭场景；最终效果以「预览」里 `@boxplay/box3` 运行时为准。
- Vox 编辑器目前支持部件级编辑（放置/擦除/涂色/吸取、多部件、调色板、`.vox` 导入），不编辑骨骼动画轨；如果某个 `.model.json` 里原本有 `shape.add` / `animation.set` 等操作，在编辑器里重存后只会保留调色板、部件和体素操作。
- 「上传」使用本机已登录的 `boxplay` 账号；`boxplay dev` 的开发者侧栏在反代预览里被替换为纯游戏画面，完整检查器可点「浏览器打开」。