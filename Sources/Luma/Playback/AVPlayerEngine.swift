import AVKit

private final class PlayerLayerView: NSView {
    let playerLayer = AVPlayerLayer()

    override init(frame: NSRect) {
        super.init(frame: frame)
        playerLayer.videoGravity = .resizeAspect
        playerLayer.backgroundColor = NSColor.black.cgColor
        layer = playerLayer
        wantsLayer = true
    }

    required init?(coder: NSCoder) { fatalError() }
}

@MainActor
final class AVPlayerEngine: NSObject, PlaybackEngine, AVPictureInPictureControllerDelegate {
    let id = "avplayer"
    var onEvent: ((PlaybackEvent) -> Void)?
    var view: NSView { layerView }
    var supportsPictureInPicture: Bool { AVPictureInPictureController.isPictureInPictureSupported() }

    private let layerView = PlayerLayerView(frame: .zero)
    private var player: AVPlayer?
    private var observations: [NSKeyValueObservation] = []
    private var endObserver: NSObjectProtocol?
    private var timeObserver: Any?
    private var pip: AVPictureInPictureController?
    private var reported = false
    private var volume: Float = 1
    private var muted = false
    private var groups: [TrackKind: AVMediaSelectionGroup] = [:]
    private var pictureCheck: DispatchWorkItem?
    private var dataMs: Int?

    func play(_ url: URL, startAt: Double) {
        stop()
        let item = AVPlayerItem(url: url)
        let player = AVPlayer(playerItem: item)
        player.volume = volume
        player.isMuted = muted
        self.player = player
        layerView.playerLayer.player = player
        let started = Date()

        observations = [
            item.observe(\.status) { [weak self] item, _ in
                let status = item.status
                let e = item.error as NSError?
                Task { @MainActor in
                    guard let self, self.player?.currentItem === item else { return }
                    if status == .failed {
                        self.onEvent?(.failed("AVPlayer yayını açamadı (\(e?.code ?? 0))"))
                    } else if status == .readyToPlay {
                        self.dataMs = self.dataMs ?? Int(Date().timeIntervalSince(started) * 1000)
                        self.loadGroups(item)
                    }
                }
            },
            player.observe(\.timeControlStatus) { [weak self] p, _ in
                let status = p.timeControlStatus
                Task { @MainActor in
                    guard let self, self.player === p, self.reported else { return }
                    switch status {
                    case .waitingToPlayAtSpecifiedRate: self.onEvent?(.waiting)
                    case .playing: self.onEvent?(.resumed)
                    case .paused: self.onEvent?(.paused)
                    @unknown default: break
                    }
                }
            },
            layerView.playerLayer.observe(\.isReadyForDisplay) { [weak self] _, _ in
                Task { @MainActor in self?.reportFirstFrame(since: started) }
            },
            // HLS reports its size a little after the first picture.
            item.observe(\.presentationSize) { [weak self] _, _ in
                Task { @MainActor in self?.reportFirstFrame(since: started) }
            },
        ]
        endObserver = NotificationCenter.default.addObserver(
            forName: AVPlayerItem.didPlayToEndTimeNotification, object: item, queue: .main
        ) { [weak self] _ in
            MainActor.assumeIsolated { self?.onEvent?(.ended) }
        }
        // Once a second: the stall watchdog and the timeline need it.
        timeObserver = player.addPeriodicTimeObserver(forInterval: CMTime(seconds: 1, preferredTimescale: 10), queue: .main) { [weak self] time in
            MainActor.assumeIsolated {
                guard let self, let item = self.player?.currentItem, self.reported else { return }
                let now = time.seconds
                var ahead: Double?
                for value in item.loadedTimeRanges {
                    let r = value.timeRangeValue
                    if now >= r.start.seconds - 0.1, now <= r.end.seconds { ahead = r.end.seconds - now }
                }
                let d = item.duration.seconds
                self.onEvent?(.time(position: now, duration: d.isFinite ? d : 0, ahead: ahead))
            }
        }
        if startAt > 0 { player.seek(to: CMTime(seconds: startAt, preferredTimescale: 600)) }
        player.play()
        watchForSoundOnly(item, since: nil)
    }

    /// HEVC inside MPEG-TS segments plays as sound without ever getting a video track. More
    /// waiting does not help, so the other engine is asked as soon as this has held for a while.
    private func watchForSoundOnly(_ item: AVPlayerItem, since: Date?) {
        let work = DispatchWorkItem { [weak self] in
            guard let self, self.player?.currentItem === item, !self.reported else { return }
            let kinds = item.tracks.compactMap { $0.assetTrack?.mediaType }
            let soundOnly = item.status == .readyToPlay && self.player?.timeControlStatus == .playing
                && kinds.contains(.audio) && !kinds.contains(.video) && item.presentationSize.width == 0
            let start = soundOnly ? since ?? Date() : nil
            if let start, Date().timeIntervalSince(start) >= 2 {
                self.onEvent?(.failed("AVPlayer görüntü izini açamadı"))
            } else {
                self.watchForSoundOnly(item, since: start)
            }
        }
        pictureCheck = work
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5, execute: work)
    }

    private func loadGroups(_ item: AVPlayerItem) {
        Task { @MainActor [weak self] in
            let audio = try? await item.asset.loadMediaSelectionGroup(for: .audible)
            let subs = try? await item.asset.loadMediaSelectionGroup(for: .legible)
            guard let self, self.player?.currentItem === item else { return }
            self.groups[.audio] = audio ?? nil
            self.groups[.subtitle] = subs ?? nil
        }
    }

    private func reportFirstFrame(since started: Date) {
        guard !reported, layerView.playerLayer.isReadyForDisplay,
              let size = player?.currentItem?.presentationSize, size.width > 0 else { return }
        reported = true
        pictureCheck?.cancel()
        let ms = Int(Date().timeIntervalSince(started) * 1000)
        onEvent?(.playing(width: Int(size.width), height: Int(size.height), firstFrameMs: ms, dataMs: dataMs))
    }

    func stop() {
        reported = false
        pictureCheck?.cancel()
        pictureCheck = nil
        dataMs = nil
        groups = [:]
        observations.forEach { $0.invalidate() }
        observations = []
        if let endObserver { NotificationCenter.default.removeObserver(endObserver) }
        endObserver = nil
        if let timeObserver { player?.removeTimeObserver(timeObserver) }
        timeObserver = nil
        if pip?.isPictureInPictureActive == true { pip?.stopPictureInPicture() }
        pip = nil
        player?.pause()
        player?.replaceCurrentItem(with: nil)
        layerView.playerLayer.player = nil
        player = nil
    }

    func setPaused(_ paused: Bool) {
        if paused { player?.pause() } else { player?.play() }
    }

    func seek(to seconds: Double) {
        player?.seek(to: CMTime(seconds: seconds, preferredTimescale: 600)) { [weak self] finished in
            guard finished else { return }
            Task { @MainActor in self?.onEvent?(.seeked) }
        }
    }

    func setVolume(_ volume: Double, muted: Bool) {
        self.volume = Float(volume)
        self.muted = muted
        player?.volume = self.volume
        player?.isMuted = muted
    }

    func tracks(_ kind: TrackKind) -> [MediaTrack] {
        guard let group = groups[kind], let item = player?.currentItem else { return [] }
        let current = item.currentMediaSelection.selectedMediaOption(in: group)
        return group.options.enumerated().map { MediaTrack(id: $0.offset, name: $0.element.displayName, selected: $0.element == current) }
    }

    func select(_ kind: TrackKind, id: Int) {
        guard let group = groups[kind], let item = player?.currentItem else { return }
        if id < 0 {
            if group.allowsEmptySelection { item.select(nil, in: group) }
        } else if group.options.indices.contains(id) {
            item.select(group.options[id], in: group)
        }
    }

    func stats() -> [String: Any] {
        guard reported, let item = player?.currentItem else { return [:] }
        var out: [String: Any] = [:]
        let size = item.presentationSize
        if size.width > 0 {
            out["width"] = Int(size.width)
            out["height"] = Int(size.height)
        }
        for track in item.tracks where track.isEnabled {
            guard let asset = track.assetTrack else { continue }
            let codec = (asset.formatDescriptions as! [CMFormatDescription]).first.map { Self.codecName(CMFormatDescriptionGetMediaSubType($0)) }
            if asset.mediaType == .video {
                if let codec { out["videoCodec"] = codec }
                if track.currentVideoFrameRate > 0 {
                    out["fps"] = Double(track.currentVideoFrameRate)
                    out["fpsMeasured"] = true
                } else if asset.nominalFrameRate > 0 {
                    out["fps"] = Double(asset.nominalFrameRate)
                    out["fpsMeasured"] = false
                }
                if asset.estimatedDataRate > 0 {
                    out["bitrate"] = Double(asset.estimatedDataRate)
                    out["bitrateMeasured"] = false
                }
            } else if asset.mediaType == .audio, let codec {
                out["audioCodec"] = codec
            }
        }
        if let events = item.accessLog()?.events, let last = events.last {
            if last.indicatedBitrate > 0 {
                out["bitrate"] = last.indicatedBitrate
                out["bitrateMeasured"] = false
            }
            let dropped = events.map(\.numberOfDroppedVideoFrames).filter { $0 >= 0 }
            if !dropped.isEmpty { out["dropped"] = dropped.reduce(0, +) }
        }
        let now = item.currentTime().seconds
        for value in item.loadedTimeRanges {
            let r = value.timeRangeValue
            if now >= r.start.seconds - 0.1, now <= r.end.seconds { out["bufferSeconds"] = r.end.seconds - now }
        }
        return out
    }

    private static func codecName(_ code: FourCharCode) -> String {
        let text = String(bytes: [24, 16, 8, 0].map { UInt8(truncatingIfNeeded: code >> $0) }, encoding: .ascii)?
            .trimmingCharacters(in: .whitespaces) ?? ""
        let known = ["avc1": "H.264", "avc3": "H.264", "hvc1": "HEVC", "hev1": "HEVC", "dvh1": "Dolby Vision (HEVC)",
                     "av01": "AV1", "mp4v": "MPEG-4", "aac": "AAC", "mp4a": "AAC", "ac-3": "AC-3", "ec-3": "E-AC-3", ".mp3": "MP3"]
        return known[text] ?? text
    }

    func togglePictureInPicture() {
        guard player != nil else { return }
        if pip == nil {
            pip = AVPictureInPictureController(playerLayer: layerView.playerLayer)
            pip?.delegate = self
        }
        guard let pip else { return }
        if pip.isPictureInPictureActive {
            pip.stopPictureInPicture()
        } else {
            startWhenPossible(pip, triesLeft: 20)
        }
    }

    /// A new controller needs a moment before it reports that PiP is possible.
    private func startWhenPossible(_ pip: AVPictureInPictureController, triesLeft: Int) {
        guard self.pip === pip else { return }
        if pip.isPictureInPicturePossible { return pip.startPictureInPicture() }
        guard triesLeft > 0 else { return log("pip not-possible") }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { [weak self] in
            self?.startWhenPossible(pip, triesLeft: triesLeft - 1)
        }
    }

    nonisolated func pictureInPictureControllerDidStartPictureInPicture(_: AVPictureInPictureController) {
        log("pip started")
    }

    nonisolated func pictureInPictureControllerDidStopPictureInPicture(_: AVPictureInPictureController) {
        log("pip stopped")
    }

    nonisolated func pictureInPictureController(_: AVPictureInPictureController, failedToStartPictureInPictureWithError error: Error) {
        log("pip failed \((error as NSError).code)")
    }
}
