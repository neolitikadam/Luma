import AppKit

/// Native blur under the player's glass surfaces. The page says where they are; the video is
/// a native view, so CSS cannot blur it. No views exist while nothing is reported.
@MainActor
final class GlassLayer: NSView {
    /// Page coordinates start at the top left.
    override var isFlipped: Bool { true }
    override func hitTest(_: NSPoint) -> NSView? { nil }

    func show(_ rects: [[Double]]) {
        let valid = rects.filter { $0.count == 5 && $0[2] > 0 && $0[3] > 0 }.prefix(8)
        while subviews.count > valid.count { subviews.last?.removeFromSuperview() }
        for (i, r) in valid.enumerated() {
            let view: NSVisualEffectView
            if i < subviews.count, let existing = subviews[i] as? NSVisualEffectView {
                view = existing
            } else {
                view = NSVisualEffectView()
                view.material = .hudWindow
                view.blendingMode = .withinWindow
                view.state = .active
                view.wantsLayer = true
                addSubview(view)
            }
            view.frame = NSRect(x: r[0], y: r[1], width: r[2], height: r[3])
            view.maskImage = Self.mask(radius: r[4])
        }
    }

    private static func mask(radius: Double) -> NSImage {
        let r = CGFloat(min(40, max(0, radius)))
        let side = r * 2 + 1
        let image = NSImage(size: NSSize(width: side, height: side), flipped: false) { rect in
            NSBezierPath(roundedRect: rect, xRadius: r, yRadius: r).fill()
            return true
        }
        image.capInsets = NSEdgeInsets(top: r, left: r, bottom: r, right: r)
        image.resizingMode = .stretch
        return image
    }
}
