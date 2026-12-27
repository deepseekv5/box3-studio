// Box3 Studio — macOS 原生壳（WKWebView）
// 内核：老攸元宇宙 dao3 复刻（github.com/deepseekv5/dao3）的引擎代码内嵌在 public/kernel/ 里
// 启动本地 Node 服务（server.mjs），然后加载 http://127.0.0.1:43610
import Cocoa
import WebKit

let studioPort = Int(ProcessInfo.processInfo.environment["BOX3_STUDIO_PORT"] ?? "43610") ?? 43610
let baseURLString = "http://127.0.0.1:\(studioPort)/"
let healthURLString = "http://127.0.0.1:\(studioPort)/api/health"

func logURL() -> URL {
    let dir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs")
    try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    return dir.appendingPathComponent("Box3Studio.log")
}

func appendLog(_ text: String) {
    let line = "[\(ISO8601DateFormatter().string(from: Date()))] \(text)\n"
    let url = logURL()
    if let h = try? FileHandle(forWritingTo: url) {
        h.seekToEndOfFile()
        h.write(line.data(using: .utf8)!)
        try? h.close()
    } else {
        try? line.write(to: url, atomically: true, encoding: .utf8)
    }
}

func serverHealthy() -> Bool {
    guard let url = URL(string: healthURLString) else { return false }
    var request = URLRequest(url: url)
    request.timeoutInterval = 0.9
    let cfg = URLSessionConfiguration.ephemeral
    cfg.timeoutIntervalForRequest = 0.9
    cfg.requestCachePolicy = .reloadIgnoringLocalCacheData
    let sem = DispatchSemaphore(value: 0)
    var alive = false
    URLSession(configuration: cfg).dataTask(with: request) { _, resp, _ in
        if let h = resp as? HTTPURLResponse, h.statusCode == 200 { alive = true }
        sem.signal()
    }.resume()
    _ = sem.wait(timeout: .now() + 1.3)
    return alive
}

func findNodeBinary() -> String? {
    let candidates = ["/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node"]
    for p in candidates where FileManager.default.isExecutableFile(atPath: p) { return p }
    // 兜底：问登录 shell
    let proc = Process()
    proc.executableURL = URL(fileURLWithPath: "/bin/zsh")
    proc.arguments = ["-lc", "command -v node"]
    let pipe = Pipe()
    proc.standardOutput = pipe
    try? proc.run()
    proc.waitUntilExit()
    let data = pipe.fileHandleForReading.readDataToEndOfFile()
    let s = String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    return s.isEmpty ? nil : s
}

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate {
    var window: NSWindow!
    var webView: WKWebView!
    var loadingLabel: NSTextField!
    var spinner: NSProgressIndicator!
    var serverProcess: Process?
    var startedServer = false
    var didLoad = false

    // 服务端资源目录：优先 App 包内 Resources，其次 .app 上级目录（开发态）
    func studioRoot() -> URL {
        let fm = FileManager.default
        if let res = Bundle.main.resourceURL, fm.fileExists(atPath: res.appendingPathComponent("server.mjs").path) {
            return res
        }
        let exe = URL(fileURLWithPath: CommandLine.arguments[0]).resolvingSymlinksInPath()
        let parent = exe.deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        return parent
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        NSApp.appearance = NSAppearance(named: .darkAqua)
        buildMenu()
        buildWindow()
        NSApp.activate(ignoringOtherApps: true)

        if serverHealthy() {
            appendLog("已有 Box3 Studio 服务在运行，直接加载")
            loadApp()
            return
        }
        startServerAndLoad()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func applicationWillTerminate(_ notification: Notification) {
        if startedServer, let p = serverProcess, p.isRunning {
            p.terminate()
        }
    }

    // MARK: - UI

    func buildWindow() {
        let frame = NSRect(x: 0, y: 0, width: 1440, height: 900)
        window = NSWindow(contentRect: frame, styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "Box3 Studio"
        window.minSize = NSSize(width: 1120, height: 720)
        window.backgroundColor = NSColor(calibratedRed: 0.06, green: 0.075, blue: 0.105, alpha: 1)
        window.center()
        window.setFrameAutosaveName("Box3StudioMainWindow")

        let cfg = WKWebViewConfiguration()
        cfg.preferences.setValue(true, forKey: "developerExtrasEnabled")
        cfg.defaultWebpagePreferences.allowsContentJavaScript = true
        cfg.mediaTypesRequiringUserActionForPlayback = []
        webView = WKWebView(frame: window.contentView!.bounds, configuration: cfg)
        webView.autoresizingMask = [.width, .height]
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.setValue(false, forKey: "drawsBackground")
        if #available(macOS 13.3, *) { webView.isInspectable = true }
        window.contentView!.addSubview(webView)

        loadingLabel = NSTextField(labelWithString: "正在启动 Box3 Studio 本地服务…")
        loadingLabel.textColor = NSColor(calibratedWhite: 0.72, alpha: 1)
        loadingLabel.font = NSFont.systemFont(ofSize: 15, weight: .medium)
        loadingLabel.alignment = .center
        loadingLabel.frame = NSRect(x: 0, y: 0, width: 420, height: 24)
        loadingLabel.autoresizingMask = [.minXMargin, .maxXMargin, .minYMargin, .maxYMargin]
        window.contentView!.addSubview(loadingLabel)
        loadingLabel.frame.origin = NSPoint(x: (window.contentView!.bounds.width - 420) / 2, y: window.contentView!.bounds.height / 2 + 6)

        spinner = NSProgressIndicator(frame: NSRect(x: window.contentView!.bounds.width / 2 - 14, y: window.contentView!.bounds.height / 2 - 34, width: 28, height: 28))
        spinner.style = .spinning
        spinner.controlSize = .regular
        spinner.autoresizingMask = [.minXMargin, .maxXMargin, .minYMargin, .maxYMargin]
        window.contentView!.addSubview(spinner)
        spinner.startAnimation(nil)

        window.makeKeyAndOrderFront(nil)
    }

    func buildMenu() {
        let main = NSMenu()

        // 应用菜单
        let appItem = NSMenuItem()
        main.addItem(appItem)
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "关于 Box3 Studio", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "隐藏 Box3 Studio", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        let hideOthers = appMenu.addItem(withTitle: "隐藏其他", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h")
        hideOthers.keyEquivalentModifierMask = [.command, .option]
        appMenu.addItem(withTitle: "全部显示", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        appMenu.addItem(NSMenuItem.separator())
        appMenu.addItem(withTitle: "退出 Box3 Studio", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu

        // 编辑菜单（确保 WKWebView 内输入框支持复制粘贴）
        let editItem = NSMenuItem()
        main.addItem(editItem)
        let editMenu = NSMenu(title: "编辑")
        editMenu.addItem(withTitle: "撤销", action: Selector(("undo:")), keyEquivalent: "z")
        let redo = editMenu.addItem(withTitle: "重做", action: Selector(("redo:")), keyEquivalent: "z")
        redo.keyEquivalentModifierMask = [.command, .shift]
        editMenu.addItem(NSMenuItem.separator())
        editMenu.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "拷贝", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = editMenu

        // 显示菜单
        let viewItem = NSMenuItem()
        main.addItem(viewItem)
        let viewMenu = NSMenu(title: "显示")
        viewMenu.addItem(withTitle: "重新载入页面", action: #selector(reloadPage), keyEquivalent: "r")
        viewMenu.addItem(withTitle: "放大", action: #selector(zoomIn), keyEquivalent: "+")
        viewMenu.addItem(withTitle: "缩小", action: #selector(zoomOut), keyEquivalent: "-")
        viewMenu.addItem(withTitle: "实际大小", action: #selector(zoomReset), keyEquivalent: "0")
        viewItem.submenu = viewMenu

        // 窗口菜单
        let winItem = NSMenuItem()
        main.addItem(winItem)
        let winMenu = NSMenu(title: "窗口")
        winMenu.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        winMenu.addItem(withTitle: "缩放", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        winMenu.addItem(NSMenuItem.separator())
        winMenu.addItem(withTitle: "关闭窗口", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        winItem.submenu = winMenu
        NSApp.windowsMenu = winMenu

        NSApp.mainMenu = main
    }

    @objc func reloadPage() { webView.reload() }
    @objc func zoomIn() { webView.pageZoom = min(2.0, webView.pageZoom + 0.1) }
    @objc func zoomOut() { webView.pageZoom = max(0.5, webView.pageZoom - 0.1) }
    @objc func zoomReset() { webView.pageZoom = 1.0 }

    // MARK: - Server

    func startServerAndLoad() {
        guard let node = findNodeBinary() else {
            showError("找不到 Node.js（需要 18+）。请先安装 Node.js，或设置环境变量 BOX3_STUDIO_NODE 指向 node 可执行文件。")
            return
        }
        let nodeBin = ProcessInfo.processInfo.environment["BOX3_STUDIO_NODE"] ?? node
        let root = studioRoot()
        let serverPath = root.appendingPathComponent("server.mjs").path
        guard FileManager.default.fileExists(atPath: serverPath) else {
            showError("找不到服务端文件 server.mjs（期望位置：\(serverPath)）。请把 Box3 Studio.app 放在 box3-studio 文件夹内，或用启动脚本启动。")
            return
        }
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: nodeBin)
        proc.arguments = [serverPath]
        proc.currentDirectoryURL = root
        var env = ProcessInfo.processInfo.environment
        env["BOX3_STUDIO_PORT"] = String(studioPort)
        let extraPaths = ["/opt/homebrew/bin", "/usr/local/bin", "\(NSHomeDirectory())/.boxplay/bin"]
        env["PATH"] = (extraPaths + [env["PATH"] ?? "/usr/bin:/bin"]).joined(separator: ":")
        if env["LANG"] == nil { env["LANG"] = "zh_CN.UTF-8" }
        proc.environment = env
        let logHandle = FileHandle(forWritingAtPath: logURL().path) ?? {
            FileManager.default.createFile(atPath: logURL().path, contents: nil)
            return FileHandle(forWritingAtPath: logURL().path)!
        }()
        logHandle.seekToEndOfFile()
        proc.standardOutput = logHandle
        proc.standardError = logHandle
        do {
            try proc.run()
            serverProcess = proc
            startedServer = true
            appendLog("已启动本地服务 (pid \(proc.processIdentifier)): \(nodeBin) \(serverPath)")
        } catch {
            showError("启动本地服务失败：\(error.localizedDescription)")
            return
        }
        pollHealth(attempts: 60)
    }

    func pollHealth(attempts: Int) {
        DispatchQueue.global().asyncAfter(deadline: .now() + 0.25) { [weak self] in
            guard let self = self else { return }
            if serverHealthy() {
                DispatchQueue.main.async { self.loadApp() }
            } else if attempts > 0 {
                self.pollHealth(attempts: attempts - 1)
            } else {
                DispatchQueue.main.async { self.showError("本地服务启动超时。请查看日志：\(logURL().path)") }
            }
        }
    }

    func loadApp() {
        guard let url = URL(string: baseURLString) else { return }
        webView.load(URLRequest(url: url))
    }

    func showError(_ message: String) {
        spinner.stopAnimation(nil)
        loadingLabel.stringValue = message
        loadingLabel.maximumNumberOfLines = 6
        loadingLabel.frame = NSRect(x: (window.contentView!.bounds.width - 520) / 2, y: window.contentView!.bounds.height / 2 - 80, width: 520, height: 120)
        loadingLabel.cell?.wraps = true
        loadingLabel.textColor = NSColor(calibratedRed: 1.0, green: 0.55, blue: 0.55, alpha: 1)
    }

    // MARK: - WKNavigationDelegate

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        didLoad = true
        spinner.stopAnimation(nil)
        spinner.isHidden = true
        loadingLabel.isHidden = true
        if let t = webView.title, !t.isEmpty { window.title = t }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        if !didLoad { showError("加载页面失败：\(error.localizedDescription)") }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if !didLoad { showError("加载页面失败：\(error.localizedDescription)") }
    }

    // MARK: - WKUIDelegate

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        // target=_blank / window.open → 用系统浏览器打开
        if let url = navigationAction.request.url {
            NSWorkspace.shared.open(url)
        }
        return nil
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "好")
        alert.beginSheetModal(for: window) { _ in completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "确定")
        alert.addButton(withTitle: "取消")
        alert.beginSheetModal(for: window) { resp in completionHandler(resp == .alertFirstButtonReturn) }
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let alert = NSAlert()
        alert.messageText = prompt
        let input = NSTextField(frame: NSRect(x: 0, y: 0, width: 280, height: 24))
        input.stringValue = defaultText ?? ""
        alert.accessoryView = input
        alert.addButton(withTitle: "确定")
        alert.addButton(withTitle: "取消")
        alert.beginSheetModal(for: window) { resp in completionHandler(resp == .alertFirstButtonReturn ? input.stringValue : nil) }
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.run()