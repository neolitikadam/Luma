import AppKit

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate {
    private var controller: MainWindowController?

    func applicationDidFinishLaunching(_: Notification) {
        NSApp.mainMenu = makeMenu()
        let controller = MainWindowController()
        guard controller.prepare() else { return NSApp.terminate(nil) }
        self.controller = controller
        controller.showWindow(nil)
        controller.showIntroIfWanted()
        NSApp.activate()
    }

    func applicationShouldTerminateAfterLastWindowClosed(_: NSApplication) -> Bool { true }

    func applicationWillTerminate(_: Notification) { controller?.stop() }

    @objc private func checkForUpdates(_: Any?) { controller?.checkForUpdates() }

    private func makeMenu() -> NSMenu {
        let main = NSMenu()
        func add(_ title: String, _ items: [NSMenuItem]) {
            let holder = NSMenuItem()
            holder.submenu = NSMenu(title: title)
            items.forEach { holder.submenu?.addItem($0) }
            main.addItem(holder)
        }
        func item(_ title: String, _ action: Selector, _ key: String, _ mods: NSEvent.ModifierFlags = .command) -> NSMenuItem {
            let i = NSMenuItem(title: title, action: action, keyEquivalent: key)
            i.keyEquivalentModifierMask = mods
            return i
        }
        add("Luma", [
            item("Luma Hakkında", #selector(NSApplication.orderFrontStandardAboutPanel(_:)), ""),
            item("Güncellemeleri Kontrol Et…", #selector(checkForUpdates(_:)), ""),
            .separator(),
            item("Luma’yı Gizle", #selector(NSApplication.hide(_:)), "h"),
            item("Luma’dan Çık", #selector(NSApplication.terminate(_:)), "q"),
        ])
        add("Düzen", [
            item("Kes", #selector(NSText.cut(_:)), "x"),
            item("Kopyala", #selector(NSText.copy(_:)), "c"),
            item("Yapıştır", #selector(NSText.paste(_:)), "v"),
            item("Tümünü Seç", #selector(NSText.selectAll(_:)), "a"),
        ])
        add("Pencere", [
            item("Küçült", #selector(NSWindow.performMiniaturize(_:)), "m"),
            item("Büyüt", #selector(NSWindow.performZoom(_:)), ""),
            item("Kapat", #selector(NSWindow.performClose(_:)), "w"),
            item("Tam Ekran", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]),
        ])
        return main
    }
}
