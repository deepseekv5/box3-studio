## Box3 Studio 1.6.0 · macOS + Windows

- **免装 Node.js / npm**：Windows 与 macOS 客户端内置 Node（Electron `ELECTRON_RUN_AS_NODE`）+ 内嵌 npm（`vendor/npm`）+ 内嵌 BoxPlay CLI，配合 `node` 垫片让 `npm run build` / Vite 脚本直接跑通，下载解压即用
- **GitHub Actions 自动构建**：打 `v*` tag 自动构建 macOS / Windows 双端安装包并上传 Release；推 `main` 自动部署官网 GitHub Pages
- **发布直达 BoxPlay（dao3.fun）**：地图工程自动打成静态运行包（内核 / 体素 / 模型 / 音乐 / 界面 / 天气），Box3 / Vite 工程自动 `npm run build` 后经内嵌 BoxPlay CLI 上传，浏览器确认后得作品页与试玩链接
- **性能**：静态资源 gzip + ETag/304 + 内存缓存（首屏体积约 1/4）；内核 / 运行页同源加速
- **检查更新**：设置页接入 GitHub Release，发现新版本直接打开下载页
- **运行态 UI**：1920×1080 设计稿等比缩放、`ratio + offset` 锚点 / `autoResize` / `imageDisplayMode` 完整解析、装饰 UI 穿透不挡点击

官网：https://deepseekv5.github.io/box3-studio/
