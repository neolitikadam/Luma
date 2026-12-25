import AppKit

/// Name of the video decoder module libVLC last said it is using. Written from libVLC's threads.
private enum DecoderLog {
    static let lock = NSLock()
    nonisolated(unsafe) static var module: String?

    typealias Format = @convention(c) (UnsafeMutablePointer<CChar>, Int, UnsafePointer<CChar>, UnsafeMutableRawPointer?) -> Int32
    nonisolated(unsafe) static let format: Format? = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "vsnprintf").map { unsafeBitCast($0, to: Format.self) }

    /// Only "using … module" lines are formatted; nothing is printed or kept but the module name.
    static let callback: @convention(c) (UnsafeMutableRawPointer?, Int32, OpaquePointer?, UnsafePointer<CChar>?, UnsafeMutableRawPointer?) -> Void = { _, _, _, fmt, args in
        guard let fmt, strstr(fmt, "using %s module") != nil, let format = DecoderLog.format else { return }
        var buffer = [CChar](repeating: 0, count: 256)
        _ = buffer.withUnsafeMutableBufferPointer { format($0.baseAddress!, 256, fmt, args) }
        let line = String(cString: buffer)
        guard let found = line.range(of: "video decoder module \"") else { return }
        let name = line[found.upperBound...].prefix { $0 != "\"" }
        lock.lock()
        module = String(name)
        lock.unlock()
    }

    static func take(reset: Bool = false) -> String? {
        lock.lock()
        defer { lock.unlock() }
        if reset { module = nil }
        return module
    }
}

/// Backend for direct MPEG-TS and whatever AVPlayer cannot open. Loads the libVLC 3 that
/// scripts/build-app.sh puts into the app bundle.
private struct LibVLC {
    typealias New = @convention(c) (Int32, UnsafePointer<UnsafePointer<CChar>?>?) -> OpaquePointer?
    typealias MediaNew = @convention(c) (OpaquePointer, UnsafePointer<CChar>) -> OpaquePointer?
    typealias PlayerNew = @convention(c) (OpaquePointer) -> OpaquePointer?
    typealias SetView = @convention(c) (OpaquePointer, UnsafeMutableRawPointer?) -> Void
    typealias Play = @convention(c) (OpaquePointer) -> Int32
    typealias Act = @convention(c) (OpaquePointer) -> Void
    typealias State = @convention(c) (OpaquePointer) -> Int32
    typealias Size = @convention(c) (OpaquePointer, UInt32, UnsafeMutablePointer<UInt32>, UnsafeMutablePointer<UInt32>) -> Int32
    typealias Stats = @convention(c) (OpaquePointer, UnsafeMutableRawPointer) -> Int32
    typealias Option = @convention(c) (OpaquePointer, UnsafePointer<CChar>) -> Void
    typealias GetTime = @convention(c) (OpaquePointer) -> Int64
    typealias SetTime = @convention(c) (OpaquePointer, Int64) -> Void
    typealias SetInt = @convention(c) (OpaquePointer, Int32) -> Void
    typealias SetIntR = @convention(c) (OpaquePointer, Int32) -> Int32
    typealias GetInt = @convention(c) (OpaquePointer) -> Int32
    typealias Tracks = @convention(c) (OpaquePointer) -> UnsafeMutableRawPointer?
    typealias TracksRelease = @convention(c) (UnsafeMutableRawPointer) -> Void
    typealias LogSet = @convention(c) (OpaquePointer, UnsafeMutableRawPointer, UnsafeMutableRawPointer?) -> Void
    typealias EsGet = @convention(c) (OpaquePointer, UnsafeMutablePointer<UnsafeMutableRawPointer?>) -> UInt32
    typealias EsRelease = @convention(c) (UnsafeMutableRawPointer, UInt32) -> Void
    typealias CodecName = @convention(c) (Int32, UInt32) -> UnsafePointer<CChar>?

    /// For the performance panel only. Playback does not depend on any of these being found.
    struct Extras {
        var logSet: LogSet?
        var esGet: EsGet?
        var esRelease: EsRelease?
        var codecName: CodecName?
    }
    let extras: Extras

    let new: New, mediaNew: MediaNew, playerNew: PlayerNew, setView: SetView, play: Play
    let stop: Act, releasePlayer: Act, releaseMedia: Act, state: State, size: Size, stats: Stats
    let option: Option, time: GetTime, length: GetTime, setTime: SetTime, setPause: SetInt
    let setVolume: SetIntR, setMute: SetInt
    let audioTracks: Tracks, audioTrack: GetInt, setAudioTrack: SetIntR
    let spuTracks: Tracks, spu: GetInt, setSpu: SetIntR, tracksRelease: TracksRelease

    /// Bundled by scripts/build-app.sh. VLC.app is not used at run time.
    static let root = (Bundle.main.resourcePath ?? "") + "/vlc"

    static func load() -> LibVLC? {
        guard dlopen(root + "/lib/libvlccore.dylib", RTLD_NOW | RTLD_GLOBAL) != nil,
              let h = dlopen(root + "/lib/libvlc.dylib", RTLD_NOW) else { return nil }
        func sym<T>(_ name: String, _: T.Type) -> T? {
            dlsym(h, name).map { unsafeBitCast($0, to: T.self) }
        }
        guard let new = sym("libvlc_new", New.self),
              let mediaNew = sym("libvlc_media_new_location", MediaNew.self),
              let playerNew = sym("libvlc_media_player_new_from_media", PlayerNew.self),
              let setView = sym("libvlc_media_player_set_nsobject", SetView.self),
              let play = sym("libvlc_media_player_play", Play.self),
              let stop = sym("libvlc_media_player_stop", Act.self),
              let releasePlayer = sym("libvlc_media_player_release", Act.self),
              let releaseMedia = sym("libvlc_media_release", Act.self),
              let state = sym("libvlc_media_player_get_state", State.self),
              let size = sym("libvlc_video_get_size", Size.self),
              let stats = sym("libvlc_media_get_stats", Stats.self),
              let option = sym("libvlc_media_add_option", Option.self),
              let time = sym("libvlc_media_player_get_time", GetTime.self),
              let length = sym("libvlc_media_player_get_length", GetTime.self),
              let setTime = sym("libvlc_media_player_set_time", SetTime.self),
              let setPause = sym("libvlc_media_player_set_pause", SetInt.self),
              let setVolume = sym("libvlc_audio_set_volume", SetIntR.self),
              let setMute = sym("libvlc_audio_set_mute", SetInt.self),
              let audioTracks = sym("libvlc_audio_get_track_description", Tracks.self),
              let audioTrack = sym("libvlc_audio_get_track", GetInt.self),
              let setAudioTrack = sym("libvlc_audio_set_track", SetIntR.self),
              let spuTracks = sym("libvlc_video_get_spu_description", Tracks.self),
              let spu = sym("libvlc_video_get_spu", GetInt.self),
              let setSpu = sym("libvlc_video_set_spu", SetIntR.self),
              let tracksRelease = sym("libvlc_track_description_list_release", TracksRelease.self) else { return nil }
        let extras = Extras(logSet: sym("libvlc_log_set", LogSet.self), esGet: sym("libvlc_media_tracks_get", EsGet.self),
                            esRelease: sym("libvlc_media_tracks_release", EsRelease.self), codecName: sym("libvlc_media_get_codec_description", CodecName.self))
        return LibVLC(extras: extras, new: new, mediaNew: mediaNew, playerNew: playerNew, setView: setView, play: play,
                      stop: stop, releasePlayer: releasePlayer, releaseMedia: releaseMedia,
                      state: state, size: size, stats: stats, option: option, time: time, length: length,
                      setTime: setTime, setPause: setPause, setVolume: setVolume, setMute: setMute,
                      audioTracks: audioTracks, audioTrack: audioTrack, setAudioTrack: setAudioTrack,
                      spuTracks: spuTracks, spu: spu, setSpu: setSpu, tracksRelease: tracksRelease)
    }
}

/// The one libVLC instance of the process. Created by whichever asks first, under a lock,
/// so a channel opened while the warm-up is still running waits for it.
private enum VLCRuntime {
    struct Ready: @unchecked Sendable {
        let lib: LibVLC
        let instance: OpaquePointer
    }
    struct Problem: Error { let message: String }

    static let lock = NSLock()
    nonisolated(unsafe) static var ready: Ready?

    static func get() -> Result<Ready, Problem> {
        lock.lock()
        defer { lock.unlock() }
        if let ready { return .success(ready) }
        setenv("VLC_PLUGIN_PATH", LibVLC.root + "/plugins", 1)
        guard let lib = LibVLC.load() else { return .failure(Problem(message: "libVLC yüklenemedi")) }
        var options = ["--quiet", "--no-video-title-show", "--network-caching=300"]
        if ProcessInfo.processInfo.environment["LUMA_VLC_VERBOSE"] != nil { options[0] = "-vv" }
        let args = options.map { (s: String) in strdup(s) }
        defer { args.forEach { free($0) } }
        let pointers: [UnsafePointer<CChar>?] = args.map { UnsafePointer($0) }
        guard let instance = pointers.withUnsafeBufferPointer({ lib.new(Int32($0.count), $0.baseAddress) }) else {
            return .failure(Problem(message: "libVLC başlatılamadı"))
        }
        if let logSet = lib.extras.logSet, options[0] == "--quiet" {
            logSet(instance, unsafeBitCast(DecoderLog.callback, to: UnsafeMutableRawPointer.self), nil)
        }
        let value = Ready(lib: lib, instance: instance)
        ready = value
        return .success(value)
    }
}

@MainActor
final class VLCEngine: PlaybackEngine {
    let id = "vlc"
    var onEvent: ((PlaybackEvent) -> Void)?
    /// Layer-backed: libVLC draws with a CAOpenGLLayer, which is invisible in a plain view
    /// below the transparent web view.
    let view: NSView = {
        let v = NSView()
        v.wantsLayer = true
        v.layer?.backgroundColor = NSColor.black.cgColor
        return v
    }()
    let supportsPictureInPicture = false

    private var lib: LibVLC?
    private var instance: OpaquePointer?
    private var media: OpaquePointer?
    private var player: OpaquePointer?
    private var timer: Timer?
    private var started = Date()
    private var reported = false
    private var dataMs: Int?
    private var lastState: Int32 = -1
    private var seeking = false
    private var volume = 1.0
    private var muted = false
    private var sample: (at: Date, displayed: Int32, bytes: Int32)?

    /// Loading libVLC and its plugins takes about a second; done in the background while a channel list is open.
    func warm() {
        guard lib == nil else { return }
        DispatchQueue.global(qos: .utility).async { _ = VLCRuntime.get() }
    }

    private func prepare() -> String? {
        guard instance == nil else { return nil }
        switch VLCRuntime.get() {
        case let .success(ready):
            lib = ready.lib
            instance = ready.instance
            return nil
        case let .failure(problem): return problem.message
        }
    }

    func play(_ url: URL, startAt: Double) {
        stop()
        started = Date()
        if let problem = prepare() {
            onEvent?(.failed(problem))
            return
        }
        guard let lib else { return }
        _ = DecoderLog.take(reset: true)
        sample = nil
        guard let instance, let media = lib.mediaNew(instance, url.absoluteString) else {
            onEvent?(.failed("libVLC başlatılamadı"))
            return
        }
        if startAt > 0 { lib.option(media, ":start-time=\(startAt)") }
        guard let player = lib.playerNew(media) else {
            lib.releaseMedia(media)
            onEvent?(.failed("libVLC oynatıcısı oluşturulamadı"))
            return
        }
        self.media = media
        self.player = player
        lib.setView(player, Unmanaged.passUnretained(view).toOpaque())
        reported = false
        dataMs = nil
        lastState = -1
        guard lib.play(player) == 0 else {
            stop()
            onEvent?(.failed("libVLC yayını açamadı"))
            return
        }
        schedule(every: 0.05)
    }

    /// Polls quickly until the first picture, then once a second for state and position.
    private func schedule(every interval: TimeInterval) {
        timer?.invalidate()
        let t = Timer(timeInterval: interval, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.poll() }
        }
        t.tolerance = interval / 4
        RunLoop.main.add(t, forMode: .common)
        timer = t
    }

    private func poll() {
        guard let lib, let player, let media else { return }
        let state = lib.state(player)
        switch state {
        case 6:
            timer?.invalidate()
            onEvent?(.ended)
            return
        case 7:
            stop()
            onEvent?(.failed("libVLC yayını açamadı"))
            return
        default: break
        }
        if !reported {
            // libvlc_media_stats_t is 15 32-bit fields; index 8 is i_displayed_pictures.
            var stats = [Int32](repeating: 0, count: 16)
            _ = stats.withUnsafeMutableBytes { lib.stats(media, $0.baseAddress!) }
            var w: UInt32 = 0, h: UInt32 = 0
            if dataMs == nil, stats[0] > 0 || stats[2] > 0 { dataMs = Int(Date().timeIntervalSince(started) * 1000) }
            if stats[8] > 0, lib.size(player, 0, &w, &h) == 0, w > 0 {
                reported = true
                lastState = 3
                applyVolume()
                tagColors(of: view, height: Int(h))
                onEvent?(.playing(width: Int(w), height: Int(h), firstFrameMs: Int(Date().timeIntervalSince(started) * 1000), dataMs: dataMs))
                schedule(every: 1)
            } else if Date().timeIntervalSince(started) > 20 {
                stop()
                onEvent?(.failed("20 saniyede görüntü gelmedi"))
            }
            return
        }
        if state != lastState {
            if state == 4 { onEvent?(.paused) } else if state == 3 { onEvent?(.resumed) }
            lastState = state
        }
        if seeking {
            seeking = false
            onEvent?(.seeked)
        }
        onEvent?(.time(position: Double(max(0, lib.time(player))) / 1000, duration: Double(max(0, lib.length(player))) / 1000, ahead: nil))
    }

    /// libVLC 3 leaves its OpenGL layer without a colour space, so macOS shows it unmanaged
    /// and visibly more saturated than AVPlayer. SDR HD video is BT.709.
    private func tagColors(of view: NSView, height: Int) {
        if let layer = view.layer as? CAOpenGLLayer {
            var name = height > 576 ? CGColorSpace.itur_709 : CGColorSpace.sRGB
            // The same curve AVPlayer uses for BT.709.
            if #available(macOS 15, *), height > 576 { name = CGColorSpace.coreMedia709 }
            layer.colorspace = CGColorSpace(name: name)
        }
        view.subviews.forEach { tagColors(of: $0, height: height) }
    }

    func stop() {
        timer?.invalidate()
        timer = nil
        reported = false
        seeking = false
        guard let lib else { return }
        if let player {
            lib.stop(player)
            lib.releasePlayer(player)
        }
        if let media { lib.releaseMedia(media) }
        player = nil
        media = nil
    }

    func setPaused(_ paused: Bool) {
        guard let lib, let player else { return }
        lib.setPause(player, paused ? 1 : 0)
    }

    func seek(to seconds: Double) {
        guard let lib, let player else { return }
        lib.setTime(player, Int64(seconds * 1000))
        seeking = true
    }

    private func applyVolume() {
        guard let lib, let player else { return }
        _ = lib.setVolume(player, Int32(volume * 100))
        lib.setMute(player, muted ? 1 : 0)
    }

    func setVolume(_ volume: Double, muted: Bool) {
        self.volume = volume
        self.muted = muted
        applyVolume()
    }

    func tracks(_ kind: TrackKind) -> [MediaTrack] {
        guard let lib, let player, reported else { return [] }
        let head = kind == .audio ? lib.audioTracks(player) : lib.spuTracks(player)
        let current = kind == .audio ? lib.audioTrack(player) : lib.spu(player)
        var out: [MediaTrack] = []
        // libvlc_track_description_t: int id; char *name; next
        var node = head
        while let n = node {
            let id = n.load(as: Int32.self)
            let name = n.load(fromByteOffset: 8, as: UnsafePointer<CChar>?.self).map { String(cString: $0) } ?? "\(id)"
            if id >= 0 { out.append(MediaTrack(id: Int(id), name: name, selected: id == current)) }
            node = n.load(fromByteOffset: 16, as: UnsafeMutableRawPointer?.self)
        }
        if let head { lib.tracksRelease(head) }
        return out
    }

    func select(_ kind: TrackKind, id: Int) {
        guard let lib, let player else { return }
        _ = kind == .audio ? lib.setAudioTrack(player, Int32(id)) : lib.setSpu(player, Int32(id))
    }

    func togglePictureInPicture() {}

    func stats() -> [String: Any] {
        guard let lib, let player, let media, reported else { return [:] }
        var out: [String: Any] = [:]
        var w: UInt32 = 0, h: UInt32 = 0
        if lib.size(player, 0, &w, &h) == 0, w > 0 {
            out["width"] = Int(w)
            out["height"] = Int(h)
        }
        if let decoder = DecoderLog.take() { out["decoder"] = decoder }
        var raw = [Int32](repeating: 0, count: 16)
        if raw.withUnsafeMutableBytes({ lib.stats(media, $0.baseAddress!) }) != 0 {
            out["dropped"] = Int(raw[9])
            let now = Date()
            let bytes = raw[2] != 0 ? raw[2] : raw[0]
            if let last = sample, case let dt = now.timeIntervalSince(last.at), dt > 0.5, dt < 5 {
                out["fps"] = Double(raw[8] &- last.displayed) / dt
                out["fpsMeasured"] = true
                let read = bytes &- last.bytes
                if read > 0 {
                    out["bitrate"] = Double(read) * 8 / dt
                    out["bitrateMeasured"] = true
                }
            }
            sample = (now, raw[8], bytes)
        }
        if let get = lib.extras.esGet, let release = lib.extras.esRelease {
            var list: UnsafeMutableRawPointer?
            let count = get(media, &list)
            if let list, count > 0 {
                // libvlc_media_track_t: codec u32, fourcc u32, id, type (0 audio, 1 video)
                for i in 0 ..< Int(count) {
                    let track = list.load(fromByteOffset: i * 8, as: UnsafeRawPointer.self)
                    let codec = track.load(as: UInt32.self)
                    let type = track.load(fromByteOffset: 12, as: Int32.self)
                    guard type == 0 || type == 1, codec != 0,
                          let name = lib.extras.codecName?(type, codec).map({ String(cString: $0) }), !name.isEmpty else { continue }
                    let key = type == 1 ? "videoCodec" : "audioCodec"
                    if out[key] == nil { out[key] = name }
                }
                release(list, count)
            }
        }
        return out
    }
}
