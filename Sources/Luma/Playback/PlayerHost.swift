import AppKit

/// Owns the engines. One stream at a time; if the first engine cannot produce a
/// picture, the other one is tried once.
@MainActor
final class PlayerHost {
    private let container: NSView
    private var engines: [EngineKind: PlaybackEngine] = [:]
    private var active: PlaybackEngine?
    private var session = 0
    private var timeout: DispatchWorkItem?
    private var volume = 1.0
    private var muted = false
    private var usage = ProcessUsage()
    private var requested = Date()
    var send: (([String: Any]) -> Void)?
    var stopped: (() -> Void)?
    var isPlaying: Bool { active != nil }

    init(container: NSView) { self.container = container }

    private func engine(_ kind: EngineKind) -> PlaybackEngine {
        if let e = engines[kind] { return e }
        let e: PlaybackEngine = kind == .vlc ? VLCEngine() : AVPlayerEngine()
        engines[kind] = e
        return e
    }

    func play(_ url: URL, session: Int, startAt: Double, preferred: EngineKind?) {
        release()
        self.session = session
        requested = Date()
        attempt(url, EngineKind.order(for: url, preferred: preferred), startAt: startAt)
    }

    private func attempt(_ url: URL, _ order: [EngineKind], startAt: Double) {
        release()
        guard let kind = order.first else { return }
        let rest = Array(order.dropFirst())
        let e = engine(kind)
        active = e
        e.view.frame = container.bounds
        e.view.autoresizingMask = [.width, .height]
        container.addSubview(e.view)
        var shown = false
        // Time spent on an engine that did not work out before this one was asked.
        let fallbackMs = Int(Date().timeIntervalSince(requested) * 1000)
        let giveUp: (String) -> Void = { [weak self] message in
            guard let self else { return }
            log("failed engine=\(e.id) \(message)")
            if !shown, !rest.isEmpty {
                log("fallback to \(rest[0].rawValue)")
                self.attempt(url, rest, startAt: startAt)
            } else {
                self.stop()
                self.emit(["event": "error", "message": message])
            }
        }
        e.onEvent = { [weak self] event in
            guard let self, self.active === e else { return }
            switch event {
            case let .playing(w, h, ms, dataMs):
                shown = true
                self.timeout?.cancel()
                log("playing engine=\(e.id) \(w)x\(h) firstFrameMs=\(ms) dataMs=\(dataMs ?? -1) fallbackMs=\(fallbackMs)")
                var info: [String: Any] = ["event": "playing", "engine": e.id, "width": w, "height": h, "firstFrameMs": ms, "fallbackMs": fallbackMs, "pip": e.supportsPictureInPicture]
                if let dataMs { info["dataMs"] = dataMs }
                self.emit(info)
            case let .time(position, duration, ahead):
                var info: [String: Any] = ["event": "time", "position": position, "duration": duration]
                if let ahead { info["ahead"] = ahead }
                self.emit(info)
            case .waiting: self.emit(["event": "waiting"])
            case .resumed: self.emit(["event": "resumed"])
            case .paused: self.emit(["event": "paused"])
            case .seeked: self.emit(["event": "seeked"])
            case .ended: self.emit(["event": "ended"])
            case let .failed(message): giveUp(message)
            }
        }
        // A silent engine is not waited for forever while another one could play.
        if !rest.isEmpty {
            let work = DispatchWorkItem { [weak self] in
                guard self?.active === e, !shown else { return }
                giveUp("9 saniyede görüntü gelmedi")
            }
            timeout = work
            DispatchQueue.main.asyncAfter(deadline: .now() + 9, execute: work)
        }
        e.setVolume(volume, muted: muted)
        e.play(url, startAt: startAt)
    }

    private func emit(_ info: [String: Any]) {
        var event = info
        event["type"] = "player"
        event["session"] = session
        send?(event)
    }

    private func release() {
        timeout?.cancel()
        timeout = nil
        guard let e = active else { return }
        active = nil
        e.onEvent = nil
        e.stop()
        e.view.removeFromSuperview()
    }

    func stop() {
        release()
        stopped?()
    }
    func warm() { engine(.vlc).warm() }
    func setPaused(_ paused: Bool) { active?.setPaused(paused) }
    func seek(to seconds: Double) { active?.seek(to: seconds) }
    func pip() { active?.togglePictureInPicture() }

    func setVolume(_ volume: Double, muted: Bool) {
        self.volume = volume
        self.muted = muted
        active?.setVolume(volume, muted: muted)
    }

    func select(_ kind: TrackKind, id: Int) { active?.select(kind, id: id) }

    func stats() -> [String: Any] {
        var out = usage.read()
        if let e = active {
            out.merge(e.stats()) { _, new in new }
            out["engine"] = e.id
        }
        return out
    }

    func tracks() -> [String: Any] {
        func list(_ kind: TrackKind) -> [[String: Any]] {
            (active?.tracks(kind) ?? []).map { ["id": $0.id, "name": $0.name, "selected": $0.selected] }
        }
        return ["audio": list(.audio), "subtitle": list(.subtitle)]
    }
}
