// 签到 · macOS 外壳：原生窗口 + WKWebView，自带本地 Node 服务
import Cocoa
import WebKit

let kPort = 4290
let kURL = URL(string: "http://127.0.0.1:\(kPort)/")!

@main
final class App: NSObject, NSApplicationDelegate {
    static func main() {
        let app = NSApplication.shared
        let delegate = App()
        app.delegate = delegate
        app.setActivationPolicy(.accessory)
        app.run()
    }

    var window: NSWindow!
    var webView: WKWebView!
    var server: Process?
    var ownedServer = false
    var statusItem: NSStatusItem?

    // MARK: - 生命周期

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenu()
        buildWindow()
        buildStatusItem()
        startServerIfNeeded {
            self.webView.load(URLRequest(url: kURL))
        }
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationWillTerminate(_ notification: Notification) {
        if ownedServer, let server, server.isRunning {
            server.terminate()
        }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }

    // MARK: - 窗口

    func buildWindow() {
        let rect = NSRect(x: 0, y: 0, width: 1180, height: 820)
        window = NSWindow(
            contentRect: rect,
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "签到"
        window.titlebarAppearsTransparent = false
        window.titleVisibility = .hidden
        window.titlebarSeparatorStyle = .none
        window.backgroundColor = NSColor(calibratedWhite: 0.98, alpha: 1)
        window.minSize = NSSize(width: 900, height: 600)
        window.isReleasedWhenClosed = false
        window.setFrameAutosaveName("wbcheckin.lite.window")
        window.delegate = self
        window.center()

        let config = WKWebViewConfiguration()
        config.preferences.setValue(true, forKey: "developerExtrasEnabled")

        webView = WKWebView(frame: rect, configuration: config)
        webView.navigationDelegate = self
        webView.setValue(false, forKey: "drawsBackground")
        webView.autoresizingMask = [.width, .height]

        let container = NSView(frame: rect)
        container.addSubview(webView)
        window.contentView = container
        // 纯菜单栏应用：启动不弹窗，页面在后台加载；点菜单栏 ✓ 再显示
    }

    func buildMenu() {
        let main = NSMenu()

        let appItem = NSMenuItem()
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "关于签到", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "隐藏签到", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "退出签到", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appItem.submenu = appMenu
        main.addItem(appItem)

        let editItem = NSMenuItem()
        let editMenu = NSMenu(title: "编辑")
        editMenu.addItem(withTitle: "撤销", action: Selector(("undo:")), keyEquivalent: "z")
        editMenu.addItem(withTitle: "重做", action: Selector(("redo:")), keyEquivalent: "Z")
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "拷贝", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editItem.submenu = editMenu
        main.addItem(editItem)

        let viewItem = NSMenuItem()
        let viewMenu = NSMenu(title: "显示")
        let reload = NSMenuItem(title: "重新载入", action: #selector(reload), keyEquivalent: "r")
        reload.target = self
        viewMenu.addItem(reload)
        viewItem.submenu = viewMenu
        main.addItem(viewItem)

        let winItem = NSMenuItem()
        let winMenu = NSMenu(title: "窗口")
        winMenu.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        winMenu.addItem(withTitle: "缩放", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        winItem.submenu = winMenu
        main.addItem(winItem)

        NSApp.mainMenu = main
    }

    @objc func reload() {
        webView.load(URLRequest(url: kURL))
    }

    // MARK: - 菜单栏常驻

    func dbg(_ text: String) {
        let line = "\(Date()) \(text)\n"
        if let h = FileHandle(forWritingAtPath: "/tmp/wb-tray-debug.log") {
            h.seekToEndOfFile(); h.write(Data(line.utf8)); h.closeFile()
        } else {
            try? line.write(toFile: "/tmp/wb-tray-debug.log", atomically: true, encoding: .utf8)
        }
    }

    func buildStatusItem() {
        dbg("buildStatusItem enter")
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        dbg("item=\(item) button=\(item.button != nil)")
        if let url = Bundle.main.resourceURL?.appendingPathComponent("status-check.png"),
           let image = NSImage(contentsOf: url) {
            image.isTemplate = true
            image.size = NSSize(width: 18, height: 18)
            item.button?.image = image
            dbg("image loaded, size=\(image.size)")
        } else {
            item.button?.title = "✓"
            dbg("image NOT loaded, fallback title")
        }
        dbg("button width=\(item.button?.frame.width ?? -1)")
        item.button?.toolTip = "签到 · 点这里回主窗口"

        let menu = NSMenu()
        menu.addItem(withTitle: "显示主窗口", action: #selector(showMainWindow), keyEquivalent: "")
        menu.addItem(withTitle: "立即签到全部", action: #selector(signAllNow), keyEquivalent: "")
        item.menu = menu
        statusItem = item
        dbg("menu set, statusItem stored")
    }

    @objc func showMainWindow() {
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        // 打开主界面就要签 + 刷新（页面可能因后台节流没收到 visibility 变化，显式喊一声）
        webView?.evaluateJavaScript("window.__wbOnShow && window.__wbOnShow()", completionHandler: nil)
    }

    /// 托盘里点「立即签到全部」：拿页面里的 token 调本地接口，然后回主窗口看结果
    @objc func signAllNow() {
        showMainWindow()
        guard let pageURL = URL(string: "http://127.0.0.1:\(kPort)/") else { return }
        let task = URLSession.shared.dataTask(with: pageURL) { data, _, _ in
            guard
                let data,
                let html = String(data: data, encoding: .utf8),
                let range = html.range(of: "name=\"wb-token\" content=\""),
                let end = html[range.upperBound...].firstIndex(of: "\"")
            else { return }
            let token = String(html[range.upperBound..<end])
            var req = URLRequest(url: URL(string: "http://127.0.0.1:\(kPort)/api/checkin")!)
            req.httpMethod = "POST"
            req.setValue(token, forHTTPHeaderField: "X-WB-Token")
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = Data("\"id\":\"all\"".utf8)
            URLSession.shared.dataTask(with: req).resume()
        }
        task.resume()
    }

    // MARK: - 本地服务

    /// 端口已在监听就直接用（比如开发时手动开着的那个）。
    func startServerIfNeeded(_ done: @escaping () -> Void) {
        if portOpen() {
            done()
            return
        }
        // 首选：随包分发的独立服务（bun --compile，朋友机器零依赖）
        var executable: URL?
        var arguments: [String] = []
        var customEnv: [String: String]?

        if let bundled = Bundle.main.resourceURL?.appendingPathComponent("checkin-server-arm64"),
           FileManager.default.isExecutableFile(atPath: bundled.path) {
            executable = bundled
        } else if
            let node = findNode(),
            let script = Bundle.main.resourceURL?.appendingPathComponent("app/server/index.mjs"),
            FileManager.default.fileExists(atPath: script.path) {
            // 开发回退：系统 node + 源码脚本
            executable = node
            arguments = [script.path]
            var env = ProcessInfo.processInfo.environment
            env["PATH"] = "\(node.deletingLastPathComponent().path):/usr/bin:/bin:/usr/sbin:/sbin"
            customEnv = env
        }

        guard let executableURL = executable else {
            showError("找不到本地服务（内置服务二进制和 Node 都不可用）。")
            return
        }

        let p = Process()
        p.executableURL = executableURL
        p.arguments = arguments
        p.environment = customEnv ?? ProcessInfo.processInfo.environment
        p.standardOutput = FileHandle.nullDevice
        p.standardError = FileHandle.nullDevice

        do {
            try p.run()
            server = p
            ownedServer = true
        } catch {
            showError("启动本地服务失败：\(error.localizedDescription)")
            return
        }

        waitForPort(deadline: Date().addingTimeInterval(20)) { ready in
            if ready { done() } else { self.showError("本地服务没有在 20 秒内就绪。") }
        }
    }

    func portOpen() -> Bool {
        let sock = socket(AF_INET, SOCK_STREAM, 0)
        defer { close(sock) }
        var addr = sockaddr_in()
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = in_port_t(UInt16(kPort).bigEndian)
        addr.sin_addr.s_addr = inet_addr("127.0.0.1")
        let result = withUnsafePointer(to: &addr) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                connect(sock, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        return result == 0
    }

    func waitForPort(deadline: Date, _ done: @escaping (Bool) -> Void) {
        if portOpen() { return done(true) }
        if Date() > deadline { return done(false) }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) {
            self.waitForPort(deadline: deadline, done)
        }
    }

    func findNode() -> URL? {
        var candidates: [String] = [
            "/opt/homebrew/bin/node",
            "/usr/local/bin/node",
            "/usr/bin/node",
        ]
        let home = FileManager.default.homeDirectoryForCurrentUser
        for base in ["/.workbuddy/binaries/node/versions", "/.nvm/versions/node", "/.volta/bin"] {
            let dir = home.appendingPathComponent(base)
            if let list = try? FileManager.default.contentsOfDirectory(atPath: dir.path) {
                for v in list.sorted(by: >) {
                    candidates.append(dir.appendingPathComponent(v).appendingPathComponent("bin/node").path)
                }
            }
        }
        candidates.append(home.appendingPathComponent("/.volta/bin/node").path)
        for path in candidates where FileManager.default.isExecutableFile(atPath: path) {
            return URL(fileURLWithPath: path)
        }
        // 兜底：交给 PATH 解析
        if let out = shellWhich("node") { return URL(fileURLWithPath: out) }
        return nil
    }

    func shellWhich(_ name: String) -> String? {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/bin/zsh")
        p.arguments = ["-lc", "command -v \(name)"]
        let pipe = Pipe()
        p.standardOutput = pipe
        try? p.run()
        p.waitUntilExit()
        let data = pipe.fileHandleForReading.readDataToEndOfFile()
        let text = String(decoding: data, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
        return text.isEmpty ? nil : text
    }

    func showError(_ message: String) {
        let alert = NSAlert()
        alert.messageText = "签到 · 启动失败"
        alert.informativeText = message
        alert.alertStyle = .critical
        alert.addButton(withTitle: "退出")
        alert.runModal()
        NSApp.terminate(nil)
    }
}

// MARK: - 关窗隐藏

extension App: NSWindowDelegate {
    func windowShouldClose(_ sender: NSWindow) -> Bool {
        sender.orderOut(nil)
        return false
    }
}

// MARK: - 外链

extension App: WKNavigationDelegate {
    func webView(
        _ webView: WKWebView,
        decidePolicyFor action: WKNavigationAction,
        decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
    ) {
        guard let url = action.request.url else { return decisionHandler(.allow) }
        let scheme = url.scheme?.lowercased() ?? ""
        if scheme == "http" || scheme == "https" || scheme == "about" {
            return decisionHandler(.allow)
        }
        // workbuddy:// 之类交给系统
        NSWorkspace.shared.open(url)
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) {
            webView.load(URLRequest(url: kURL))
        }
    }
}
