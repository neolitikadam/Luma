import AppKit

struct MediaTrack {
    let id: Int
    let name: String
    let selected: Bool
}

enum PlaybackEvent {
    /// dataMs: time until the engine had something from the server (libVLC: first bytes,
    /// AVPlayer: ready to play). nil if it was not observed before the picture.
    case playing(width: Int, height: Int, firstFrameMs: Int, dataMs: Int?)
    case time(position: Double, duration: Double, ahead: Double?)
    case waiting
    case resumed
    case paused
    case seeked
    case ended
    /// The message is shown in the interface and printed. It must never contain the source URL.
    case failed(String)
}

enum TrackKind: String { case audio, subtitle }

/// One video backend. The rest of the app only knows this protocol.
@MainActor
protocol PlaybackEngine: AnyObject {
    var id: String { get }
    var view: NSView { get }
    var onEvent: ((PlaybackEvent) -> Void)? { get set }
    var supportsPictureInPicture: Bool { get }
    func play(_ url: URL, startAt: Double)
    /// Releases the stream, its network connection and its decoder.
    func stop()
    func setPaused(_ paused: Bool)
    func seek(to seconds: Double)
    /// 0...1
    func setVolume(_ volume: Double, muted: Bool)
    func tracks(_ kind: TrackKind) -> [MediaTrack]
    /// id -1 turns subtitles off.
    func select(_ kind: TrackKind, id: Int)
    func togglePictureInPicture()
    /// Loads whatever is slow to load once, without opening a stream.
    func warm()
    /// What the engine can truthfully report right now. Called only while the performance panel is open.
    func stats() -> [String: Any]
}

extension PlaybackEngine {
    func warm() {}
}

enum EngineKind: String {
    case avplayer, vlc

    /// Engines to try, in order. AVPlayer cannot open an endless MPEG-TS response
    /// (docs/oynatma-motoru.md), so it goes first only for the forms it was seen to play.
    static func order(for url: URL, preferred: EngineKind?) -> [EngineKind] {
        let first: EngineKind = preferred
            ?? (["m3u8", "mp4", "m4v", "mov"].contains(url.pathExtension.lowercased()) ? .avplayer : .vlc)
        return [first, first == .avplayer ? .vlc : .avplayer]
    }
}
