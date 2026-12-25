import AppKit
import Sparkle

/// Sparkle does the checking, verifying and installing; Luma's own page shows it.
/// Nothing here runs on a timer: one check shortly after launch, and checks the user asks for.
@MainActor
final class Updater: NSObject, SPUUserDriver {
    var send: ([String: Any]) -> Void = { _ in }
    var isPlaying: () -> Bool = { false }

    private var updater: SPUUpdater?
    private var phase = "idle"
    private var version = ""
    private var notes = ""
    private var message = ""
    private var progress = 0.0
    private var expected: UInt64 = 0
    private var received: UInt64 = 0
    private var choice: ((SPUUserUpdateChoice) -> Void)?
    private var checkAfterPlayback = false

    private static let autoKey = "LumaAutoUpdateCheck"
    private var auto: Bool {
        get { UserDefaults.standard.object(forKey: Self.autoKey) as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: Self.autoKey) }
    }

    /// Off in isolated test runs of the normal bundle, so they never touch the network.
    init(enabled: Bool) {
        super.init()
        guard enabled, Bundle.main.object(forInfoDictionaryKey: "SUPublicEDKey") != nil else { return }
        let updater = SPUUpdater(hostBundle: .main, applicationBundle: .main, userDriver: self, delegate: nil)
        do {
            try updater.start()
            self.updater = updater
        } catch {
            let e = error as NSError
            log("updater did not start \(e.domain) \(e.code)")
        }
    }

    var snapshot: [String: Any] {
        let info = Bundle.main.infoDictionary ?? [:]
        return [
            "type": "update", "phase": phase, "version": version, "notes": notes, "message": message,
            "progress": progress, "auto": auto, "available": updater != nil,
            "current": info["CFBundleShortVersionString"] as? String ?? "",
            "build": info["CFBundleVersion"] as? String ?? "",
        ]
    }

    private func show(_ phase: String, message: String = "") {
        self.phase = phase
        self.message = message
        send(snapshot)
    }

    func launched() {
        guard updater != nil else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 6) { [weak self] in self?.automaticCheck() }
    }

    private func automaticCheck() {
        guard auto, let updater, phase == "idle" else { return }
        if isPlaying() {
            checkAfterPlayback = true
        } else if updater.canCheckForUpdates {
            updater.checkForUpdatesInBackground()
        }
    }

    func playbackStopped() {
        guard checkAfterPlayback else { return }
        // A channel change stops one stream and starts the next: look again once that has settled.
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in
            guard let self, self.checkAfterPlayback, !self.isPlaying() else { return }
            self.checkAfterPlayback = false
            self.automaticCheck()
        }
    }

    func check() {
        guard let updater else { return show("error", message: "Bu kopyada güncelleme denetimi kullanılamıyor.") }
        if choice != nil { return send(snapshot) }
        updater.checkForUpdates()
    }

    func install() {
        guard !isPlaying(), let reply = choice else { return }
        choice = nil
        reply(.install)
    }

    func later() {
        guard let reply = choice else { return show("idle") }
        choice = nil
        show("idle")
        reply(.dismiss)
    }

    func setAuto(_ on: Bool) {
        auto = on
        if !on { checkAfterPlayback = false }
        send(snapshot)
    }

    // MARK: SPUUserDriver

    func show(_: SPUUpdatePermissionRequest, reply: @escaping (SUUpdatePermissionResponse) -> Void) {
        reply(SUUpdatePermissionResponse(automaticUpdateChecks: false, sendSystemProfile: false))
    }

    func showUserInitiatedUpdateCheck(cancellation _: @escaping () -> Void) { show("checking") }

    func showUpdateFound(with appcastItem: SUAppcastItem, state _: SPUUserUpdateState, reply: @escaping (SPUUserUpdateChoice) -> Void) {
        guard !appcastItem.isInformationOnlyUpdate else {
            reply(.dismiss)
            return show("idle")
        }
        choice = reply
        version = appcastItem.displayVersionString
        notes = appcastItem.itemDescription ?? ""
        log("update found \(version)")
        show("available")
    }

    func showUpdateReleaseNotes(with _: SPUDownloadData) {}
    func showUpdateReleaseNotesFailedToDownloadWithError(_: Error) {}

    func showUpdateNotFoundWithError(_: Error, acknowledgement: @escaping () -> Void) {
        show("current")
        acknowledgement()
    }

    func showUpdaterError(_ error: Error, acknowledgement: @escaping () -> Void) {
        var codes: [Int] = []
        var next: NSError? = error as NSError
        while let e = next, codes.count < 6 {
            if e.domain == SUSparkleErrorDomain { codes.append(e.code) }
            next = e.userInfo[NSUnderlyingErrorKey] as? NSError
        }
        log("update error \(codes)")
        choice = nil
        let text: String
        if codes.contains(where: { (3000 ..< 4000).contains($0) }) {
            text = "Güncelleme paketi doğrulanamadı ve yüklenmedi. Mevcut sürümün değişmedi."
        } else if codes.contains(where: { (2000 ..< 3000).contains($0) }) {
            text = "Güncelleme indirilemedi. İnternet bağlantını kontrol edip yeniden dene."
        } else if codes.contains(where: { [1003, 1004, 1005].contains($0) }) {
            text = "Luma bulunduğu yerden güncellenemiyor. Luma’yı Uygulamalar klasörüne taşıyıp yeniden aç."
        } else if codes.contains(where: { (4000 ..< 5000).contains($0) }) {
            text = "Güncelleme yüklenemedi. Mevcut sürümün değişmedi."
        } else {
            text = "Güncelleme bilgisi alınamadı. İnternet bağlantını kontrol edip yeniden dene."
        }
        show("error", message: text)
        acknowledgement()
    }

    func showDownloadInitiated(cancellation _: @escaping () -> Void) {
        expected = 0
        received = 0
        progress = 0
        show("downloading")
    }

    func showDownloadDidReceiveExpectedContentLength(_ expectedContentLength: UInt64) { expected = expectedContentLength }

    func showDownloadDidReceiveData(ofLength length: UInt64) {
        received += length
        guard expected > 0 else { return }
        let now = min(1, Double(received) / Double(expected))
        // The page hears about whole percents only.
        guard Int(now * 100) != Int(progress * 100) else { return }
        progress = now
        send(snapshot)
    }

    func showDownloadDidStartExtractingUpdate() {
        progress = 1
        show("extracting")
    }

    func showExtractionReceivedProgress(_: Double) {}

    func showReady(toInstallAndRelaunch reply: @escaping (SPUUserUpdateChoice) -> Void) {
        choice = reply
        show("ready")
    }

    func showInstallingUpdate(withApplicationTerminated _: Bool, retryTerminatingApplication _: @escaping () -> Void) {
        show("installing")
    }

    func showUpdateInstalledAndRelaunched(_: Bool, acknowledgement: @escaping () -> Void) { acknowledgement() }

    func dismissUpdateInstallation() {
        choice = nil
        if !["current", "error", "idle"].contains(phase) { show("idle") }
    }

    func showUpdateInFocus() { send(snapshot) }
}
