import AVFoundation
import AppKit

/// The Emergence opening film. Covers the window once per app launch and releases
/// its player when it ends, is skipped or fails.
@MainActor
final class IntroView: NSView {
    private var player: AVPlayer?
    private var observers: [NSObjectProtocol] = []
    private var statusObservation: NSKeyValueObservation?
    private var monitor: Any?
    private let done: () -> Void

    init(url: URL, sound: Bool, frame: NSRect, done: @escaping () -> Void) {
        self.done = done
        super.init(frame: frame)
        autoresizingMask = [.width, .height]
        let layer = AVPlayerLayer()
        layer.videoGravity = .resizeAspect
        layer.backgroundColor = NSColor.black.cgColor
        self.layer = layer
        wantsLayer = true
        let player = AVPlayer(url: url)
        player.isMuted = !sound
        layer.player = player
        self.player = player
        let center = NotificationCenter.default
        for name in [AVPlayerItem.didPlayToEndTimeNotification, AVPlayerItem.failedToPlayToEndTimeNotification] {
            observers.append(center.addObserver(forName: name, object: player.currentItem, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.finish() }
            })
        }
        statusObservation = player.currentItem?.observe(\.status) { [weak self] item, _ in
            guard item.status == .failed else { return }
            Task { @MainActor in self?.finish() }
        }
        monitor = NSEvent.addLocalMonitorForEvents(matching: [.keyDown]) { [weak self] event in
            // Escape, Return and Space skip; shortcuts such as Cmd+Q keep working.
            guard [53, 36, 49].contains(event.keyCode), event.modifierFlags.intersection([.command, .control, .option]).isEmpty else { return event }
            self?.finish()
            return nil
        }
        player.play()
        DispatchQueue.main.asyncAfter(deadline: .now() + 6) { [weak self] in self?.finish() }
    }

    required init?(coder: NSCoder) { fatalError() }

    override func mouseDown(with _: NSEvent) { finish() }

    func finish() {
        guard let player else { return }
        self.player = nil
        player.pause()
        player.replaceCurrentItem(with: nil)
        (layer as? AVPlayerLayer)?.player = nil
        statusObservation?.invalidate()
        statusObservation = nil
        observers.forEach(NotificationCenter.default.removeObserver)
        observers = []
        if let monitor { NSEvent.removeMonitor(monitor) }
        monitor = nil
        removeFromSuperview()
        log("intro released")
        done()
    }
}
