import AppKit

func log(_ message: String) {
    FileHandle.standardError.write(Data("LUMA \(redact(message))\n".utf8))
}

// Everything Luma creates is readable by this user only.
umask(0o077)

// Update-test builds only: Sparkle's relaunch has no caller to read stderr, so it goes to the test folder.
if Bundle.main.bundleIdentifier != "com.luma.macos", let dir = Bundle.main.object(forInfoDictionaryKey: "LumaTestDataDir") as? String {
    freopen(dir + "/log", "a", stderr)
}

let app = NSApplication.shared
let delegate = MainActor.assumeIsolated { AppDelegate() }
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
