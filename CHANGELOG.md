# 更新日志

所有重要改动都记录在这里。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)。

## v1.7.0 — 2026-12-27 · 专业工作台（100+ 项功能 / UI / 性能）

### 新增 · 工作台与命令面板
- **⌘K / Ctrl+K 命令面板**：模糊匹配、分组、键盘上下选择 / Enter 执行 / Esc 关闭；输入 `>` 只搜命令
- 命令面板内置 40+ 条动作：视图切换、运行 / 构建 / 检查 / 发布、展开输出、主题、缩放、项目备份 / 复制 / 重命名 / 统计、系统信息、服务事件、检查更新、打开官网 / 仓库
- **全局搜索 `/api/search`**：项目名、文件名、`assets/scripts · src · config · map` 代码行级命中（最多 90 条），命中行一键打开项目并定位到脚本文件
- 当前项目搜索 `GET /api/projects/:id/grep`
- **快捷键总表**（⌘/ 或 ?）：13 组快捷键说明
- **最近项目快捷打开**：Alt+1…9
- **首次使用引导卡片**：三条上手提示 + 直达命令面板 / 快捷键总表
- 记住输出面板、主题等偏好到 localStorage

### 新增 · 外观与界面
- **5 套主题**：石墨·靛蓝（默认）、曜石·琥珀金、深海·青蓝、墨林·翡翠、高对比·黑金；⌘⇧T 循环
- **界面密度**：紧凑 / 舒适
- **界面缩放**：85%–125%，⌘+ / ⌘- / ⌘0
- **减少动效**开关 + `prefers-reduced-motion` 适配
- 键盘可达：`:focus-visible` 焦点环、按钮过渡统一
- 主题感知的选区色与输入框聚焦环
- 状态栏扩展：**版本号**（点击看系统信息）、**服务在线指示**（25 秒心跳）、**时钟**、**新版本提示胶囊**
- 新版本检查：GitHub Releases API，6 小时本地缓存，有新版显示胶囊并可直达下载
- 首页信息条新增 Box3 Studio 版本号

### 新增 · 项目工具
- **项目统计** `GET /api/projects/:id/stats`：文件数、占用体积、脚本数 / 行数、模型、音频、图片、场景 / Voxa / 体素 / 方块种类 / 地图尺寸，文件类型占用条形图
- **一键 zip 备份** `POST /api/projects/:id/backup`：tar 自动压缩，跳过 node_modules / dist / .git，保留最近 12 份
- **备份管理** `GET /api/backups` + `DELETE /api/backups/:file`
- **复制项目** `POST /api/projects/:id/duplicate`：同目录生成「副本」，地图自动改 displayName
- **重命名项目** `POST /api/projects/:id/rename`：同步 map/meta.json、boxplay.json、config
- **在文件夹中显示** `POST /api/projects/:id/reveal`
- **复制项目路径**、**重置界面偏好**
- **新建项目双模板**：React + TypeScript（默认）与极简 TypeScript + Vite；`GET /api/templates`
- 新建项目对话框改为模板卡片选择，实时显示模板说明

### 新增 · 运行页（内核运行）
- **F3 性能监视面板**：FPS、帧耗时、JS 堆内存、Game tick、玩家坐标、状态、模型 / 网格、脚本数、内核来源、画质、画布尺寸、加载用时
- **F2 沉浸模式**：隐藏运行 HUD（设置面板保留）
- 加载耗时统计写入加载页脚注
- 进入地图失败时可「复制错误信息」
- `pagehide` 时安全停止运行，避免音频 / 定时器泄漏
- 运行页键盘焦点样式与 `prefers-reduced-motion`
- 运行页小屏（≤720px）性能面板自适应

### 新增 · 输出面板与状态
- 输出面板新增「复制输出日志」「下载输出日志（.log）」
- 全局错误捕获（`error` / `unhandledrejection`）去重 Toast，最多记录 50 条
- 在线 / 离线切换提示
- 有任务运行时离开页面提醒（`beforeunload`）
- 窗口标题随当前项目与视图同步

### 新增 · 服务端接口与性能
- `GET /api/system-info`：系统、CPU、内存、运行时（Node / Electron / Chromium / 内嵌 npm / 内嵌 BoxPlay）、工作区体积、路径
- `GET /api/events`：服务事件环（项目打开 / 任务开始 / 备份等，最近 200 条）
- `GET /api/jobs`：最近 30 条任务历史
- `GET /api/health` 扩展：运行时长与常驻内存
- **大 JSON gzip**（`okGz`）：`/api/config`、`/api/projects/:id`、`/api/projects/:id/kernel-world`，>48KB 且客户端支持时压缩
- **kernel-world 整包输出缓存**：按体素 / meta / entities / uiTree / player / ambientSound / 内核源文件 mtime 命中，最多缓存 6 个项目
- 修复 `readRawBody` 重复写入请求体的问题（POST 大请求体损坏）

### 新增 · 工程与发布
- `scripts/verify.mjs` 发布自检（版本一致性、36 个文件语法、JSON、模板完整性、官网与 docs 同步、下载链接版本、图标 sprite 引用），接入 CI 与 Release 工作流
- `CHANGELOG.md`、`.editorconfig`、GitHub Issue 模板（Bug / 功能建议）
- 官网 1.7.0：新增 3 张功能卡（10 命令面板、11 主题与界面定制、12 项目工具与运行页 HUD）、更新日志、footer 链接；同步 docs/
- `package.json` 增加 `npm run verify`

## v1.6.0 — 2026-12-27
- 免装 Node.js / npm：Electron 内置 Node + 内嵌 npm（vendor/npm）+ 内嵌 BoxPlay CLI
- GitHub Actions 自动构建双端安装包、发布 Release、部署 Pages
- 静态资源 gzip + ETag/304 内存缓存；设置页「检查更新」接 GitHub Releases
- 「发布」直达 BoxPlay（dao3.fun）：内嵌 CLI upload，浏览器确认后得作品页 / 试玩链接
- 运行态 UI 按 1920×1080 设计稿等比缩放

## v1.5.0 — 2026-12-27
- 发布真正上传 BoxPlay：地图工程自动打静态运行包（内核 / 体素 / 模型 / 音乐 / 界面 / 天气），BoxPlay 白名单过滤，`picture/` 镜像目录
- 运行态 UI 1920×1080 设计稿缩放，`ratio + offset / autoResize / imageDisplayMode` 完整解析

## v1.4.0 — 2026-12-27
- 内嵌 BoxPlay CLI 与 BoxPlay 账号系统（六位设备验证码授权）
- macOS 客户端改用 Electron（Chromium 内核）

## v1.3.0 — 2026-12-27
- 世界启动器、玩家资料页、我的发布页；官网 2.0；双端 1.3.0 打包
