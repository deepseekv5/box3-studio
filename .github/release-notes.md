## Box3 Studio 1.12.1 · 内嵌 BoxPlay CLI 升级 0.2.0

下载后解压即用：**macOS** 解压得到 `Box3 Studio.app`；**Windows** 解压后运行 `Box3 Studio/Box3 Studio.exe`。两端都内嵌 Node / npm / BoxPlay CLI，**不需要安装任何环境**。

### 1.12.1 更新
- 内嵌 BoxPlay CLI 0.1.33 → **0.2.0**（同步内嵌 `voxa-worker.cjs`）
- 0.2.0 新增自动化与平台命令：`login --automation`、`upload --non-interactive --yes`、`works list`、`analytics overview`、`skills mine`、`commands --json`、`schema / profile / preview`
- 平台管理命令组：account · versions · playtest · comments · feedback · forum · assets · jam · storage · multiplayer · leaderboards · permissions · update
- 保留 1.12.0 改动：神岛地图「预览 + 运行」双按钮、BoxProject「运行游戏」启动 BoxPlay 本地运行环境

## Box3 Studio 1.12.0 · 预览 + 运行 双按钮，神岛地图与 BoxProject 都能跑

下载后解压即用：**macOS** 解压得到 `Box3 Studio.app`；**Windows** 解压后运行 `Box3 Studio/Box3 Studio.exe`。两端都内嵌 Node / npm / BoxPlay CLI，**不需要安装任何环境**。

### 1.12.0 新增：地图类项目顶栏「预览」+「运行」
- 神岛地图（zip 导入的 Box3 地图）：「预览」+「运行」+「发布」（之前只有「运行」，没有预览按钮）
- BoxProject（.boxproject 导入的做好的游戏）：「预览」+「运行游戏」+「发布」（之前没有运行入口）
- 普通 Box3 工程：保持「构建」+「预览」+「发布」

### 1.12.0 新增：预览 / 运行各自做什么
- 预览：编辑器内 3D 快速预览（地形 / 模型 / 界面 / 音乐 / 天气，Esc 退出）；Box3 导入工程按自身包围盒自动取景，38 首音乐走 imported-media 直链播放
- 运行：神岛地图 → 内核运行页 `/play/index.html`（加载动画 → 主控玩家进图）；BoxProject → 启动 BoxPlay 本地运行环境（boxplay dev dist），预览层直接运行游戏并标明「BoxPlay 运行 · 本地游戏服务」

### 1.12.0 修复
- BoxProject 打开工程未调用 runtimeView.prepare，预览 / 运行缺少运行时资源
- 无场景模型的地图不再显示「场景模型 0/0」悬浮胶囊；空界面节点提示贴合 Box3 地图

## Box3 Studio 1.11.0 · 应用内更新重做 + 残留旧进程清理

下载后解压即用：**macOS** 解压得到 `Box3 Studio.app`；**Windows** 解压后运行 `Box3 Studio/Box3 Studio.exe`。两端都内嵌 Node / npm / BoxPlay CLI，**不需要安装任何环境**。

### 1.11.0 修复：1.9.0 收不到 1.10.0+ 更新
- 旧版（1.8.0）后台服务升级后成为孤儿进程继续占着默认端口 43610，新版本被挤到别的端口
- 更新检测之前只依赖 GitHub API（常被 403 限流），且入口只藏在项目内状态栏胶囊与 ⌘K

### 1.11.0 新增：多源并行检测 + 首页可见
- 四路并发检测：官网 latest.json / jsDelivr 镜像 / GitHub API / GitHub 网页跳转，谁先成功用谁；失败只缓存 30 秒可重试
- 首页顶部更新横幅「发现新版本 · 立即更新」+ 可点击版本号（高亮「有新版本」）
- 窗口重新聚焦 / 回到前台自动补查；后台与界面版本不一致时弹出明确提示
- 新增 docs/latest.json 更新清单（发布前自检强制校验与版本一致）

### 1.11.0 修复：旧实例残留
- 启动时自动清理同安装目录残留的旧版后台服务，新版本保证拿到默认端口 43610
- 后台服务随主进程退出自动收尾（BOX3_PARENT_PID 守护），不再产生孤儿进程
- macOS / Windows 应用内更新脚本：安装前彻底结束旧主进程与旧后台服务，替换完成强制启动新版

## Box3 Studio 1.10.0 · Box3 导入工程全量解析 + 默认浏览器授权

下载后解压即用：**macOS** 解压得到 `Box3 Studio.app`；**Windows** 解压后运行 `Box3 Studio/Box3 Studio.exe`。两端都内嵌 Node / npm / BoxPlay CLI，**不需要安装任何环境**；支持应用内更新。

### 1.10.0 新增：.boxproject 全量解析
- 地形 620,739 方块 → 可编辑场景；音乐 38 首可播放；界面节点树 + HUD 预览；雾 / 天空 / 时间 / 视距 / 雨雪实时预览并写回 `config.json` + `presentation.json`；事件音效 / 模型 / 脚本全部显示
- 搭建器侧栏展示 Box3 导入来源（原始尺寸 / 方块数 / 方块种类）；首页识别为「Box3 地图工程」

### 1.10.0 变更：BoxPlay 授权用你的 Chrome
- 登录 / 发布确认自动用系统默认浏览器（Chrome）打开授权页，不再用内嵌窗口
- 登录弹窗保留「用默认浏览器打开授权页」按钮

## Box3 Studio 1.9.0 · 应用内更新 + boxproject 场景还原

下载后解压即用：**macOS** 解压得到 `Box3 Studio.app`；**Windows** 解压后运行 `Box3 Studio/Box3 Studio.exe`。两端都内嵌 Node / npm / BoxPlay CLI，**不需要安装任何环境**。从 1.9.0 起，更新也可以在应用内完成。

### 1.9.0 新增：应用内更新
- 状态栏「新版本可用」胶囊 / ⌘K「检查更新」打开更新对话框：版本对比、更新说明、下载进度条
- 「下载更新」应用内流式下载（可断点复用已下载完整包），完成后「立即安装并重启」
- macOS：退出后自动解压、清除隔离属性并原子替换 `.app`，重新启动；失败自动回滚并定位更新包
- Windows：退出后 PowerShell 自动解压并覆盖安装目录，重新启动 `Box3 Studio.exe`
- 浏览器 / 开发模式运行时会提示前往 Releases 下载桌面版

### 1.9.0 修复：.boxproject 导入后什么都不显示
- 导入的 `.boxproject` / Box3 工程（`src/scene/maps/*/terrain.json`）自动转换为 Studio 方块场景 `src/scenes/<id>.scene.json`：搭建器、Voxa、预览全部正常显示
- 之前导入过的工程再次打开即自动转换，无需重新导入
- 预览（dev）时如果还没有构建产物，自动先执行 `npm run build`

## Box3 Studio 1.8.0 · BoxPlay 中心

下载后解压即用：**macOS** 解压得到 `Box3 Studio.app`；**Windows** 解压后运行 `Box3 Studio/Box3 Studio.exe`。两端都内嵌 Node / npm / BoxPlay CLI，**不需要安装任何环境**。

### 1.8.0 新增：BoxPlay 中心（CLI 全功能 + 云端接管）

- **云端接管**：粘贴 BoxPlay 作品 ID → 新建本地工程并 `boxplay link`，之后上传 / 发布直接更新这个云端作品；本机已关联作品一屏管理（打开工程 / 接管 / 作品管理页 / 复制 ID）
- **账号与体检**：登录状态、CLI 版本与更新检查（check-update）、doctor 本地 / 在线体检、一键 setup 安装 Skills 与 MCP、复制 `boxplay mcp` 命令
- **项目工具**：inspect（框架 / 入口 / 素材 / 诊断 / 推荐配置）、check dist --online（digest / 平台能力）、sdk / sdk box3、delivery / rotate / revoke、关联云端作品
- **AI 封面**：cover 对话框 —— 标题 / 描述 / 素材说明 / 最多 3 张参考图 / 2d·3d / 输出到 public/boxplay-cover.webp
- **素材库**：assets search（公共 / 我的、分类、分页）预览卡片，一键 assets add 添加 GLB 到 `public/assets/models/`
- **导入 .boxproject**：列出包内地图 → 勾选地图 / 入口 / 方块 schema / 缺失地形 → 导入 + 自动 npm install → 打开工程
- **dev 预览选项**：--with user,storage,leaderboards,multiplayer、--players 1-8、--scene、--no-inspector
- **发布**：Box3 工程统一走发布对话框（版本号 / 更新说明 / 公开更新 / 确认页 / 作品 ID 与试玩链接）
- 入口：顶栏「BoxPlay」、首页「接管云端作品」、⌘K 命令面板

## Box3 Studio 1.7.0 · 专业工作台

下载后解压即用：**macOS** 解压得到 `Box3 Studio.app`；**Windows** 解压后运行 `Box3 Studio/Box3 Studio.exe`。两端都内嵌 Node / npm / BoxPlay CLI，**不需要安装任何环境**。

### 1.7.0 新增（100+ 项功能 / UI / 性能）

**命令面板与搜索**
- ⌘K / Ctrl+K 命令面板：40+ 动作，模糊匹配，键盘操作，`>` 只搜命令
- 全局搜索：项目名 / 文件名 / 代码行级命中，一键打开项目并跳到脚本
- ⌘/ 快捷键总表、Alt+1…9 打开最近项目、首次使用引导卡

**外观与界面**
- 5 套主题（石墨靛蓝 / 曜石琥珀金 / 深海青蓝 / 墨林翡翠 / 高对比黑金），⌘⇧T 循环
- 界面密度（紧凑 / 舒适）、界面缩放 85%–125%（⌘+ / ⌘- / ⌘0）、减少动效
- 状态栏：版本号、服务在线心跳、时钟、新版本提示；焦点可见性；全局错误提示去重

**项目工具**
- 项目统计（文件 / 体积 / 脚本行数 / 模型 / 音频 / 图片 / 体素 / 类型占用条形图）
- 一键 zip 备份（保留最近 12 份，可列出 / 删除）、复制项目、重命名、在文件夹中显示
- 新建项目双模板：React + TypeScript（默认）与 极简 TypeScript + Vite

**运行页**
- F3 性能监视（FPS / 帧耗时 / 堆内存 / tick / 坐标 / 模型 / 脚本 / 画质 / 加载用时）
- F2 沉浸模式（隐藏 HUD）、加载耗时统计、复制错误信息、pagehide 安全停机

**服务端与性能**
- `/api/system-info`、`/api/events`、`/api/jobs`、`/api/search`、`/api/templates`、`/api/backups`、项目 stats / reveal / rename / duplicate / backup / grep
- 大 JSON gzip（config / 项目数据 / kernel-world）+ kernel-world 整包缓存
- 修复 `readRawBody` 重复写入请求体

**工程**
- `scripts/verify.mjs` 发布自检接入 CI 与 Release、CHANGELOG、Issue 模板、.editorconfig、官网 1.7.0 与 docs 同步

### 官网
https://deepseekv5.github.io/box3-studio/
