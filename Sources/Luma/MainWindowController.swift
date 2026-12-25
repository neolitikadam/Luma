import AppKit
import WebKit

@MainActor
final class MainWindowController: NSWindowController, NSWindowDelegate, WKNavigationDelegate {
    private var webView: WKWebView!
    private let videoHost = NSView()
    private let glass = GlassLayer()
    private let bridge = Bridge()
    private var player: PlayerHost!
    private var vault: Vault!
    private var store: Store!
    private let testDir: URL?
    private var updater: Updater!

    init() {
        let args = CommandLine.arguments
        testDir = args.firstIndex(of: "--data-dir").flatMap { $0 + 1 < args.count ? URL(fileURLWithPath: args[$0 + 1], isDirectory: true) : nil }
            ?? Self.pinnedTestDir

        let window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1280, height: 820),
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered, defer: false)
        window.title = "Luma"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.appearance = NSAppearance(named: .darkAqua)
        window.backgroundColor = NSColor(srgbRed: 9 / 255, green: 9 / 255, blue: 11 / 255, alpha: 1)
        window.minSize = NSSize(width: 860, height: 560)
        window.collectionBehavior = [.fullScreenPrimary]
        window.center()
        if testDir == nil { window.setFrameAutosaveName("LumaMain") }
        super.init(window: window)
        window.delegate = self
    }

    required init?(coder: NSCoder) { fatalError() }

    /// Update-test builds only. Sparkle relaunches without arguments, and such a build must
    /// never fall back to the real data. The shipped bundle id ignores the key.
    private static var pinnedTestDir: URL? {
        guard Bundle.main.bundleIdentifier != "com.luma.macos",
              let path = Bundle.main.object(forInfoDictionaryKey: "LumaTestDataDir") as? String else { return nil }
        return URL(fileURLWithPath: path, isDirectory: true)
    }

    /// Opens the data stores. Returns false if the user chose to quit.
    func prepare() -> Bool {
        while true {
            do {
                let dir: URL
                if let testDir {
                    dir = testDir
                } else {
                    dir = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
                        .appendingPathComponent("com.luma.macos", isDirectory: true)
                }
                try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
                vault = try Vault(testFile: testDir?.appendingPathComponent("vault.json"))
                store = try Store(file: dir.appendingPathComponent("luma.sqlite"), key: vault.key)
                Self.restrict(dir)
                build()
                return true
            } catch {
                // Never continue with empty data: that could overwrite what is stored.
                let alert = NSAlert()
                alert.messageText = "Luma verilerine erişilemedi"
                alert.informativeText = "Anahtar Zinciri erişimine izin verilmemiş veya veri deposu açılamamış olabilir. Hiçbir veri değiştirilmedi."
                alert.addButton(withTitle: "Yeniden dene")
                alert.addButton(withTitle: "Çık")
                log("store open failed \(error)")
                if alert.runModal() != .alertFirstButtonReturn { return false }
            }
        }
    }

    /// Data written by older versions was readable by other accounts on this Mac.
    private static func restrict(_ dir: URL) {
        let files = FileManager.default
        try? files.setAttributes([.posixPermissions: 0o700], ofItemAtPath: dir.path)
        for name in ["luma.sqlite", "luma.sqlite-wal", "luma.sqlite-shm"] {
            try? files.setAttributes([.posixPermissions: 0o600], ofItemAtPath: dir.appendingPathComponent(name).path)
        }
    }

    private func build() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = testDir == nil ? .default() : .nonPersistent()
        config.setURLSchemeHandler(SchemeHandler(), forURLScheme: "luma")
        config.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: "luma")
        webView = WKWebView(frame: .zero, configuration: config)
        // The page is transparent while a video plays, so the native view below shows through.
        webView.setValue(false, forKey: "drawsBackground")

        let root = NSView()
        for view in [videoHost, glass, webView!] as [NSView] {
            view.frame = root.bounds
            view.autoresizingMask = [.width, .height]
            root.addSubview(view)
        }
        window?.contentView = root
        window?.setContentSize(window!.frame.size)

        player = PlayerHost(container: videoHost)
        player.send = { [weak self] in self?.send($0) }
        updater = Updater(enabled: testDir == nil || Self.pinnedTestDir != nil)
        updater.send = { [weak self] in self?.send($0) }
        updater.isPlaying = { [weak self] in self?.player.isPlaying ?? false }
        player.stopped = { [weak self] in self?.updater.playbackStopped() }
        updater.launched()
        bridge.handler = { [weak self] type, body in try await self?.handle(type, body) }
        webView.navigationDelegate = self
        // A stream does not survive sleep: the page releases it first and reopens it on wake.
        let power = NSWorkspace.shared.notificationCenter
        for (name, asleep) in [(NSWorkspace.willSleepNotification, true), (NSWorkspace.didWakeNotification, false)] {
            power.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.send(["type": "power", "asleep": asleep]) }
            }
        }
        webView.load(URLRequest(url: URL(string: "luma://app/index.html")!))
    }

    func showIntroIfWanted() {
        let args = CommandLine.arguments
        if testDir != nil, !args.contains("--intro") { return }
        var animation = true, sound = true
        if let text = try? store.get("luma.v2"),
           let state = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any] {
            animation = state["introAnimation"] as? Bool ?? true
            sound = state["introSound"] as? Bool ?? true
        }
        guard animation, let root = window?.contentView,
              let url = Bundle.main.url(forResource: "luma-intro-4k-full", withExtension: "mp4") else { return }
        root.addSubview(IntroView(url: url, sound: sound, frame: root.bounds) { [weak self] in
            self?.window?.makeFirstResponder(self?.webView)
        })
    }

    private func handle(_ type: String, _ body: [String: Any]) async throws -> Any? {
        func string(_ k: String) throws -> String {
            guard let s = body[k] as? String else { throw URLError(.badURL) }
            return s
        }
        let store = self.store!
        switch type {
        case "boot":
            log("ui ready")
            return ["secrets": vault.secrets, "fullscreen": window?.styleMask.contains(.fullScreen) ?? false]
        case "secrets.set":
            try vault.setSecrets(try string("value"))
        case "kv.get":
            let k = try string("key")
            return try await Task.detached { try store.get(k) }.value ?? NSNull()
        case "kv.set":
            let k = try string("key"), v = try string("value")
            try await Task.detached { try store.set(k, v) }.value
        case "kv.del":
            try store.delete(key: try string("key"))
        case "kv.delPrefix":
            try store.delete(prefix: try string("prefix"))
        case "kv.keys":
            return try store.keys(prefix: try string("prefix"))
        case "index.put":
            let scope = try string("scope")
            guard let rows = body["rows"] as? [[String]] else { throw URLError(.badURL) }
            try await Task.detached { try store.index(scope: scope, rows: rows) }.value
        case "index.search":
            let scope = try string("scope"), q = try string("query"), limit = body["limit"] as? Int ?? 60
            return try await Task.detached { try store.search(scope: scope, query: q, limit: limit) }.value
        case "player.play":
            guard let url = URL(string: try string("url")), let session = body["session"] as? Int,
                  ["http", "https"].contains(url.scheme?.lowercased()), url.host != nil else { throw URLError(.badURL) }
            player.play(url, session: session, startAt: body["startAt"] as? Double ?? 0,
                        preferred: (body["engine"] as? String).flatMap(EngineKind.init(rawValue:)))
        case "player.stop": player.stop()
        case "update.get": return updater.snapshot
        case "update.check": updater.check()
        case "update.install": updater.install()
        case "update.later": updater.later()
        case "update.auto": updater.setAuto(body["on"] as? Bool ?? true)
        case "player.warm": player.warm()
        case "player.pause": player.setPaused(body["paused"] as? Bool ?? true)
        case "player.seek": player.seek(to: body["to"] as? Double ?? 0)
        case "player.volume":
            player.setVolume(min(1, max(0, body["volume"] as? Double ?? 1)), muted: body["muted"] as? Bool ?? false)
        case "player.tracks": return player.tracks()
        case "player.select":
            guard let kind = TrackKind(rawValue: try string("kind")), let id = body["id"] as? Int else { throw URLError(.badURL) }
            player.select(kind, id: id)
        case "player.pip": player.pip()
        case "player.stats": return player.stats()
        case "player.glass":
            guard let rects = body["rects"] as? [[Double]] else { throw URLError(.badURL) }
            glass.show(rects)
        case "window.fullscreen": window?.toggleFullScreen(nil)
        case "window.drag":
            if let event = NSApp.currentEvent, [.leftMouseDown, .leftMouseDragged].contains(event.type) { window?.performDrag(with: event) }
        case "window.zoom": window?.performZoom(nil)
        case "window.buttons":
            // Hidden together with the player controls.
            let visible = body["visible"] as? Bool ?? true
            for b in [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton] { window?.standardWindowButton(b)?.superview?.animator().alphaValue = visible ? 1 : 0 }
        case "images.clear":
            let data = webView.configuration.websiteDataStore
            await data.removeData(ofTypes: [WKWebsiteDataTypeDiskCache, WKWebsiteDataTypeMemoryCache], modifiedSince: .distantPast)
        case "test.log":
            guard testDir != nil else { throw URLError(.noPermissionsToReadFile) }
            log("test \(try string("text"))")
        case "test.shot":
            guard let testDir else { throw URLError(.noPermissionsToReadFile) }
            let name = try string("name")
            let image = try await webView.takeSnapshot(configuration: nil)
            guard let tiff = image.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
                  let png = rep.representation(using: .png, properties: [:]) else { throw URLError(.cannotDecodeContentData) }
            try png.write(to: testDir.appendingPathComponent("\(name).png"))
        case "test.size":
            guard testDir != nil, let window, let w = body["w"] as? Double, let h = body["h"] as? Double else { throw URLError(.noPermissionsToReadFile) }
            window.setFrame(NSRect(x: 0, y: 40, width: w, height: h), display: true)
        case "test.power":
            guard testDir != nil else { throw URLError(.noPermissionsToReadFile) }
            send(["type": "power", "asleep": body["asleep"] as? Bool ?? true])
        case "test.quit":
            guard testDir != nil else { throw URLError(.noPermissionsToReadFile) }
            NSApp.terminate(nil)
        default: throw URLError(.unsupportedURL)
        }
        return NSNull()
    }

    func stop() { player?.stop() }

    /// The menu command. The answer appears in the page.
    func checkForUpdates() {
        send(["type": "update.open"])
        updater.check()
    }

    private func send(_ event: [String: Any]) {
        webView.callAsyncJavaScript("window.__luma?.(event)", arguments: ["event": event], in: nil, in: .page, completionHandler: nil)
    }

    func windowDidEnterFullScreen(_: Notification) {
        log("fullscreen on")
        send(["type": "fullscreen", "on": true])
    }

    func windowDidExitFullScreen(_: Notification) {
        log("fullscreen off")
        send(["type": "fullscreen", "on": false])
    }

    func windowWillClose(_: Notification) { stop() }

    // The web view only ever shows the bundled page, in its main frame: no other document
    // is loaded where the bridge exists, and no frames or new windows are opened.
    func webView(_: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = action.request.url, action.targetFrame?.isMainFrame == true,
              url.scheme == "luma", url.host == "app", url.path == "/index.html" else { return .cancel }
        return .allow
    }

    func webView(_: WKWebView, didFinish _: WKNavigation!) {
        // Isolated test runs only: a script drives the real interface.
        guard let testDir, let script = try? String(contentsOf: testDir.appendingPathComponent("test.js"), encoding: .utf8) else { return }
        webView.evaluateJavaScript(script)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        stop()
        glass.show([])
        webView.reload()
    }
}
