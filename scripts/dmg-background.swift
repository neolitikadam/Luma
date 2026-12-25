// Draws the DMG window background. usage: swift scripts/dmg-background.swift <out.png> <scale>
import AppKit

let out = URL(fileURLWithPath: CommandLine.arguments[1]), scale = CGFloat(Double(CommandLine.arguments[2])!)
let w: CGFloat = 660, h: CGFloat = 420
let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(w * scale), pixelsHigh: Int(h * scale), bitsPerSample: 8,
    samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
rep.size = NSSize(width: w, height: h)
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
func rgb(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat, _ a: CGFloat = 1) -> NSColor { NSColor(srgbRed: r / 255, green: g / 255, blue: b / 255, alpha: a) }
NSGradient(colors: [rgb(27, 29, 37), rgb(15, 15, 19), rgb(9, 9, 11)], atLocations: [0, 0.55, 1], colorSpace: .sRGB)!
    .draw(in: NSRect(x: 0, y: 0, width: w, height: h), angle: -90)
NSGradient(starting: rgb(126, 140, 176, 0.20), ending: rgb(126, 140, 176, 0))!
    .draw(fromCenter: NSPoint(x: w / 2, y: h + 60), radius: 0, toCenter: NSPoint(x: w / 2, y: h + 60), radius: 380, options: [])
// Two frosted plates. They are light enough for Finder's dark icon labels to stay readable.
for x: CGFloat in [180, 480] {
    let plate = NSBezierPath(roundedRect: NSRect(x: x - 98, y: h - 302, width: 196, height: 208), xRadius: 30, yRadius: 30)
    NSGradient(colors: [rgb(186, 193, 208), rgb(150, 157, 173)])!.draw(in: plate, angle: -90)
    rgb(245, 247, 252, 0.45).setStroke()
    plate.lineWidth = 1
    plate.stroke()
}
let arrow = NSBezierPath()
let y = h - 190
arrow.move(to: NSPoint(x: 306, y: y)); arrow.line(to: NSPoint(x: 354, y: y))
arrow.move(to: NSPoint(x: 342, y: y + 12)); arrow.line(to: NSPoint(x: 354, y: y)); arrow.line(to: NSPoint(x: 342, y: y - 12))
arrow.lineWidth = 2; arrow.lineCapStyle = .round; arrow.lineJoinStyle = .round
rgb(245, 245, 242, 0.7).setStroke()
arrow.stroke()
let style = NSMutableParagraphStyle()
style.alignment = .center
("Luma’yı Uygulamalar klasörüne sürükle" as NSString).draw(in: NSRect(x: 0, y: 48, width: w, height: 20),
    withAttributes: [.font: NSFont.systemFont(ofSize: 13, weight: .medium), .foregroundColor: rgb(160, 160, 165), .paragraphStyle: style])
try! rep.representation(using: .png, properties: [:])!.write(to: out)
