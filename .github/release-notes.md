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
