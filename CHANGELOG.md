# 更新日志

所有重要改动都记录在这里。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)。

## v1.12.1 — 2026-12-27 · 内嵌 BoxPlay CLI 升级 0.2.0

### 更新
- 内嵌 BoxPlay CLI 从 0.1.33 升级到 0.2.0（`vendor/boxplay/boxplay.cjs` + `voxa-worker.cjs`，与官方 `https://dao3.fun/box-plugin` 0.2.0 包一致）
- 新增自动化与平台命令：`boxplay login --automation`、`boxplay upload --non-interactive --yes`、`boxplay works list`、`boxplay analytics overview`、`boxplay skills mine`、`boxplay commands --json`、`boxplay schema / profile / preview`
- 新增平台管理命令组：account · versions · playtest · comments · feedback · forum · assets · jam · storage · multiplayer · leaderboards · permissions · update
- 本机全局 `boxplay` 命令（~/.local 安装）同步升级到 0.2.0

## v1.12.0 — 2026-12-27 · 预览 + 运行 双按钮：神岛地图与 BoxProject 都能跑

### 新增 · 顶栏按项目类型给足动作
- 神岛地图（zip 导入的 Box3 地图）：「预览」+「运行」+「发布」—— 之前只有一个「运行」，首页导入的 zip 地图找不到预览按钮
- BoxProject（`.boxproject` 导入的做好的游戏）：「预览」+「运行游戏」+「发布」—— 之前只有「预览」，没有运行入口
- 普通 Box3 工程：保持「构建」+「预览」+「发布」

### 新增 · 「预览」编辑器内快速预览
- 神岛地图与 Box3 导入工程都可进入编辑器内 3D 预览：地形 / 模型 / 界面 / 音乐 / 天气，Esc 退出
- Box3 导入工程按自身体素包围盒自动取景，不再套用固定机位
- 预览音乐播放兼容 Box3 导入工程音频 `url`（imported-media 哈希文件），歌单 38 首可直接播放、切歌

### 新增 · 「运行」真正跑起来
- 神岛地图 → 内核运行页 `/play/index.html`：加载动画 → 主控玩家进图，脚本 / 界面 / 音乐 / 天气全生效
- BoxProject → 启动 BoxPlay 本地运行环境（`boxplay dev dist`，缺 dist 自动先构建），预览层 iframe 直接运行做好的游戏，顶栏标明「BoxPlay 运行 · 本地游戏服务」

### 修复
- BoxProject（`map.box3Import`）打开工程时未调用 `runtimeView.prepare`，导致预览找不到运行时资源
- 没有场景模型的地图不再显示「场景模型 0/0」悬浮胶囊
- 界面节点为空时给出贴合 Box3 地图的提示（presentation.nodes 为空）

## v1.11.0 — 2026-12-27 · 应用内更新重做 + 残留旧进程清理

### 修复 · 1.9.0 收不到 1.10.0+ 更新
- 根因一：旧版（1.8.0）后台服务在升级后成为孤儿进程继续占着默认端口 43610，新版本被挤到 43612，浏览器 / 旧窗口仍连着旧服务
- 根因二：更新检测依赖 GitHub API（常被限流 403）且失败后缓存 15 分钟；入口只藏在项目内状态栏胶囊与 ⌘K，首页完全看不到

### 新增 · 多源并行更新检测（`server.mjs`）
- 四路并发：官网 `https://deepseekv5.github.io/box3-studio/latest.json`、jsDelivr 与 fastly 镜像、GitHub API（4 秒超时）、github.com `releases/latest` 跳转兜底（5.5 秒超时），谁先成功用谁
- 检测失败只缓存 30 秒，可立即重试；成功缓存 15 分钟
- 新增 `docs/latest.json` 更新清单（版本 / 说明 / 安装包名 / 发布页），`scripts/verify.mjs` 校验其与 `package.json` 版本一致
- 返回结果附带 `source` 字段标明命中来源

### 新增 · 更新入口不再隐蔽（前端）
- 首页顶部更新横幅：`发现新版本 vX.Y.Z · 当前 vX.Y.Z` + 「立即更新」按钮 + 「稍后」收起
- 首页版本号变成可点击按钮（有新版本时高亮并显示「有新版本」），点击即打开更新对话框或检查更新
- 窗口重新聚焦 / 回到前台时若超过 20 分钟自动静默补查
- 后台服务版本（`/api/health`）与界面版本不一致时弹出明确提示：旧版后台服务仍在运行，请完全退出后重开

### 修复 · 旧实例残留（`win/main.js` + `server.mjs`）
- 启动时扫描并清理同安装目录残留的 `server.mjs` 后台进程（POSIX `ps` / Windows PowerShell CIM），保证新实例拿到默认端口 43610
- 后台服务新增 `BOX3_PARENT_PID` 守护：主进程异常退出 2 秒内自动退出，不再产生孤儿进程
- macOS 应用内更新脚本：等待主进程退出后 `pkill` 旧后台服务与旧主进程，替换完成用 `open -n` 强制启动新版
- Windows 应用内更新脚本：等待主进程退出后按命令行 / 安装目录结束残留的旧后台与旧进程，再覆盖安装并启动

## v1.10.0 — 2026-12-27 · Box3 导入工程全量解析 + 默认浏览器授权

### 新增 · .boxproject / Box3 导入工程全量解析
- 项目识别：`src/scene/index.json` + `src/scene/maps/` → projectSummary `map.box3Import`，标题取地图名，统计体素（620,739）/ 方块种类（84）/ 尺寸（256×64×256）；首页显示「Box3 地图工程」
- 打开工程显示全部地图页签：搭建 / 脚本 / 模型 / 音乐 / 界面 / 天气
- 音乐：`media.json` + `src/assets.ts` → 38 首音频（原名 + `box3_audio_N` + imported-media 哈希文件直链，可播放/上一首/下一首/循环）；`presentation.sounds` → 事件音效槽（跳跃 / 二段跳 / 落地 / 入水 / 游泳 / 出水，含 gain / pitch / 半径）
- 界面：`presentation.nodes` → 神岛 uiTree 结构（文本 / 图片 / 容器、位置尺寸锚点、背景透明度、z、可见性），HUD 预览支持 Box3 图片素材（`box3_image_N` → imported-media）
- 天气：`config.environment` + `presentation.weather` → 雾 / 天空光照 / 时间 / 视距 / 雨 / 雪 实时 3D 预览；修改自动写回 `src/scene/maps/<id>/config.json` 与 `presentation.json`（POST `/api/projects/:id/box3-map/weather`）
- 模型：`models.json` / `config/boxplay-voxa.json` / `placements.json` 摆件索引
- 搭建器侧栏新增「Box3 导入来源」：地图名 / 地图 ID / 原始尺寸 / 方块数量 / 方块种类
- 预览运行：`dev` 缺 dist 自动 `npm run build`；发布继续走 BoxPlay upload

### 变更 · BoxPlay 授权与发布确认改用系统默认浏览器
- Electron 主进程不再使用内嵌授权窗口，所有外部链接（BoxPlay 登录授权页 / 发布确认页 / 官网）一律 `shell.openExternal` 用系统默认浏览器（Chrome）打开
- 登录弹窗拿到授权链接后自动弹出浏览器并保留「用默认浏览器打开授权页」按钮；发布确认页同样自动在浏览器打开

### 修复
- Box3 导入工程的音乐 / 界面 / 天气 / 模型页签此前完全隐藏 → 现在与神岛地图一致展示
- 修复 `renderUiHud` 图片只认 `public/images/<file>` 的问题，支持素材自带 URL 与 key 查表
- 修复发布对话框把 Box3 导入工程误判为神岛地图（会走静态打包）的问题

## v1.9.0 — 2026-12-27 · 应用内更新 + .boxproject 场景还原

### 新增 · 应用内更新（macOS + Windows）
- 桌面客户端新增本地更新控制通道（`win/main.js`，仅 `127.0.0.1` + 随机端口 + 一次性 token，经 `BOX3_APP_CTL` 注入 server）
- 服务端新增 `/api/app/update/check`（GitHub Releases 最新版 + API 限流时解析 `releases/latest` 重定向兜底）、`/api/app/update/download`（流式下载到 `~/.box3-studio/updates/<tag>/`，已下载完整包自动复用）、`/api/app/update/status`（进度 / 百分比 / 错误）、`/api/app/update/install`（通知主进程退出安装）
- 更新对话框（`public/js/studio.js` + `.upd-*` 样式）：当前版 → 最新版对比、更新说明、进度条、下载更新 → 立即安装并重启；浏览器 / 开发模式自动改为「前往 Releases」并说明原因
- macOS：主进程退出后由分离脚本等待进程结束 → `ditto -x -k` 解压 → 校验并清除 `com.apple.quarantine` → 原子替换 `.app`（失败回滚旧版本并 `open -R` 更新包）；应用目录不可写时提前提示
- Windows：PowerShell 分离脚本等待主进程退出 → `Expand-Archive` → 覆盖安装目录 → 自动启动 `Box3 Studio.exe`
- 状态栏「新版本可用」胶囊与命令面板「检查更新」改用新的更新对话框

### 修复 · .boxproject / Box3 导入工程完整显示
- 服务端新增 `syncBox3ImportedScenes()`：把 Box3 导入工程的 `src/scene/maps/<id>/terrain.json`（palette + patterns 7 元组）自动转换为 Studio `src/scenes/<id>.scene.json`（regions / blocks / spawn），在 `GET /api/projects/:id` 与 `/api/projects/open` 时自动同步
- `/run` 的 `dev` 预览在 `dist/index.html` 缺失时自动先执行 `npm run build`，新导入的 `.boxproject` 工程可直接在编辑器里预览运行
- 之前已导入的工程无需重新导入：再次打开即自动生成场景文件，方块搭建器 / Voxa / 预览全部正常显示

## v1.8.0 — 2026-12-27 · BoxPlay 中心（CLI 全功能 + 云端接管）

### 新增 · BoxPlay 中心（顶栏「BoxPlay」/ 首页「接管云端作品」/ ⌘K）
- 新视图 `view-boxplay`（`public/js/boxplay.js`）：五个分页「账号与体检 · 云端接管 · 项目工具 · 素材库 · 命令参考」，沿用石墨设计语言（`.bpx-*` 样式 400+ 行）
- 顶栏新增「BoxPlay」按钮（云图标 `#i-cloud`）；首页入口卡改为 4 个（新增「接管云端作品」）；首页 / 世界 / 项目视图切换时正确隐藏该视图

### 新增 · 云端接管（boxplay link）
- 「云端接管」：输入 BoxPlay 作品 ID + 标题 + 模板 → 新建本地工程并写入 `boxplay.json` 的 `workId`，再跑 `boxplay link <workId>` 正式关联，随后自动 `boxplay sdk box3` + `npm install`，完成后直接打开工程；同一作品已关联过则直接打开已有工程
- 「把当前项目关联到云端作品」：对已打开工程执行 `boxplay link`，改绑 / 首次关联都行
- 本机云端作品列表 `GET /api/boxplay/cloud`：汇总各工程 `boxplay.json` 的 `workId`、神岛地图 `map/meta.json` 的 `boxplayWorkId` 与发布记录，显示标题 / 描述 / 标签 / 最近发布版本 / CI 交付状态，支持「打开工程 / 接管到本地 / 作品管理页（dao3.fun/works?plugin=ID）/ 复制 ID」
- 接口：`POST /api/boxplay/takeover`、`POST /api/boxplay/link`

### 新增 · CLI 全功能接入（18 个命令）
- **账号与体检**：`status`（已登录 / 站点 / 到期 / 凭据存储 / 设备）、`check-update`（当前 / 最新版本 + 10 分钟缓存，`?force=1` 强刷）、`doctor [--online]`（CLI / SDK / Skills / protocol / 宿主机版本对比）、`setup`（一键安装 Skills / MCP / 全局 CLI，确认后作为后台任务运行）
- **项目工具**：`inspect`（类型 / 框架 / 入口 / 路由 / 素材统计 / 诊断列表 / 推荐 boxplay.json 可复制）、`check dist --online`（digest / 大小 / 文件数 / 场景 / 平台能力 user·storage·leaderboards·multiplayer / 完整 JSON）、`sdk` 与 `sdk box3`、`delivery` / `delivery rotate` / `delivery revoke`、`link`
- **封面**：`cover` 对话框 —— 标题 / 封面描述 / 素材说明文件 / 最多 3 张参考图（文件选择器）/ 2d·3d·自动 / 输出路径（默认 `public/boxplay-cover.webp`，校验必须在工程内）
- **素材库**：`assets search`（关键词 / scope gallery·mine / category / limit 12 / cursor 加载更多），卡片展示 VOXA 预览图、作者、部件数、动作列表；「添加进项目」→ `assets add <id> --out public/assets/models/<label>.glb`
- **导入 .boxproject**：选择文件 → `import --list-maps` 解析地图列表 → 勾选地图 / 入口地图 / 方块 schema（auto·current·legacy）/ 缺失地形选项 / 输出目录 → `import --out … --map … --entry-map …` + 自动 `npm install` → 完成后自动打开工程
- **预览选项 dev**：勾选 `--with user,storage,leaderboards,multiplayer`、玩家数 `--players 1-8`、`--scene`、`--no-inspector`，选项记在 localStorage，一键带选项启动预览
- **上传 / 检查**：`check` 支持 `--online / --notes`；`upload` 支持 `--publish / --notes`；Box3 工程顶栏「发布」统一打开发布对话框（版本号 / 更新说明 / 公开更新复选框 / 确认页 / 结果作品 ID 与试玩链接）
- **命令参考**：BoxPlay 中心内置 CLI 命令总表（命令 · 说明 · Studio 对应入口）
- 服务端：`runBoxplayCapture`（JSON 优先解析）、`boxplayCloudWorks`、`/api/boxplay/{cloud,doctor,check-update,setup,link,takeover,assets/search,import/scan,import/start}`、`/api/projects/:id/{inspect,check-online}`，扩展 `/run` 动作：`inspect · check-update · doctor · sdk · sdk-box3 · delivery · delivery-rotate · delivery-revoke · link · cover · assets-add`

### 改进
- `actionLabel` 覆盖全部新动作；`initStudio` 注入 `showBoxplay`；命令面板新增 BoxPlay 中心 / 接管云端作品 / 素材库 / 命令参考 / 项目工具
- `scripts/verify.mjs` 纳入 `public/js/boxplay.js`
- 官网与 README 同步 1.8.0，新增「BoxPlay 中心 · CLI 全功能与云端接管」特性卡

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
