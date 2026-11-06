// 签到图标 v2 — 学 Ice/Motrix 的画法：
//   深灰渐变 squircle + 顶部内高光 + 白色粗勾（带投影）+ squircle 底部外投影
// v1 是纯平白底 + 1px 细勾，没有任何光影层次，所以显得廉价。
import AppKit

let sizes = [16, 32, 64, 128, 256, 512, 1024]
let outDir = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "."

/// macOS 风格圆角（22.5%，近似系统 squircle）。
func squirclePath(_ rect: CGRect, radiusRatio: CGFloat = 0.225) -> CGPath {
    CGPath(roundedRect: rect, cornerWidth: rect.width * radiusRatio,
           cornerHeight: rect.height * radiusRatio, transform: nil)
}

func render(_ px: Int) -> Data? {
    let size = CGFloat(px)
    guard let ctx = CGContext(
        data: nil, width: px, height: px, bitsPerComponent: 8, bytesPerRow: 0,
        space: CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else { return nil }

    ctx.setAllowsAntialiasing(true)
    ctx.interpolationQuality = .high

    let inset = size * 0.05
    let rect = CGRect(x: inset, y: inset, width: size - inset * 2, height: size - inset * 2)
    let path = squirclePath(rect)

    // 1) squircle 底部外投影（Ice 式）：把图标从桌面上"托"起来
    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: 0, height: -size * 0.018),
                  blur: size * 0.045,
                  color: CGColor(red: 0, green: 0, blue: 0, alpha: 0.35))
    ctx.setFillColor(CGColor(red: 0.05, green: 0.05, blue: 0.06, alpha: 1))
    ctx.addPath(path)
    ctx.fillPath()
    ctx.restoreGState()

    // 2) 背景：垂直渐变，上浅下深（近黑 zinc 系，保持黑白身份）
    let colors = [
        CGColor(red: 0.29, green: 0.29, blue: 0.32, alpha: 1),    // #4a4a52 顶
        CGColor(red: 0.16, green: 0.16, blue: 0.18, alpha: 1),    // 中
        CGColor(red: 0.055, green: 0.055, blue: 0.065, alpha: 1), // #0e0e10 底
    ] as CFArray
    let grad = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(),
                          colors: colors, locations: [0, 0.55, 1])!
    ctx.saveGState()
    ctx.addPath(path)
    ctx.clip()
    ctx.drawLinearGradient(grad,
                           start: CGPoint(x: rect.midX, y: rect.maxY),
                           end: CGPoint(x: rect.midX, y: rect.minY),
                           options: [])
    // 左上角一点冷光，避免死板
    let spot = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(),
                          colors: [CGColor(red: 1, green: 1, blue: 1, alpha: 0.10),
                                   CGColor(red: 1, green: 1, blue: 1, alpha: 0)] as CFArray,
                          locations: [0, 1])!
    ctx.drawRadialGradient(spot,
                           startCenter: CGPoint(x: rect.minX + rect.width * 0.22,
                                                y: rect.maxY - rect.height * 0.18),
                           startRadius: 0,
                           endCenter: CGPoint(x: rect.minX + rect.width * 0.22,
                                              y: rect.maxY - rect.height * 0.18),
                           endRadius: rect.width * 0.75,
                           options: [])
    ctx.restoreGState()

    // 3) 顶部内高光：亮边渐变只压在 squircle 上段，做出"厚度"
    ctx.saveGState()
    ctx.addPath(path)
    ctx.clip()
    let highlight = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(),
                               colors: [CGColor(red: 1, green: 1, blue: 1, alpha: 0.16),
                                        CGColor(red: 1, green: 1, blue: 1, alpha: 0)] as CFArray,
                               locations: [0, 1])!
    ctx.drawLinearGradient(highlight,
                           start: CGPoint(x: rect.midX, y: rect.maxY),
                           end: CGPoint(x: rect.midX, y: rect.maxY - rect.height * 0.35),
                           options: [])
    ctx.restoreGState()

    // 4) 白勾：粗、圆头，带自己的小投影（从背景上"浮"起来）
    let w = rect.width
    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: 0, height: -w * 0.012),
                  blur: w * 0.03,
                  color: CGColor(red: 0, green: 0, blue: 0, alpha: 0.45))
    ctx.setStrokeColor(CGColor(red: 0.985, green: 0.985, blue: 0.99, alpha: 1))
    ctx.setLineWidth(w * 0.095)
    ctx.setLineCap(.round)
    ctx.setLineJoin(.round)
    ctx.move(to: CGPoint(x: rect.minX + w * 0.235, y: rect.minY + w * 0.52))
    ctx.addLine(to: CGPoint(x: rect.minX + w * 0.43, y: rect.minY + w * 0.315))
    ctx.addLine(to: CGPoint(x: rect.minX + w * 0.775, y: rect.minY + w * 0.72))
    ctx.strokePath()
    ctx.restoreGState()

    guard let image = ctx.makeImage() else { return nil }
    return NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])
}

/// 菜单栏模板勾（透明底黑勾，系统自动反色）
func renderCheck(_ px: Int) -> Data? {
    guard let ctx = CGContext(
        data: nil, width: px, height: px, bitsPerComponent: 8, bytesPerRow: 0,
        space: CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else { return nil }
    let s = CGFloat(px)
    ctx.setStrokeColor(CGColor(red: 0, green: 0, blue: 0, alpha: 1))
    ctx.setLineWidth(s * 0.15)
    ctx.setLineCap(.round)
    ctx.setLineJoin(.round)
    ctx.move(to: CGPoint(x: s * 0.17, y: s * 0.53))
    ctx.addLine(to: CGPoint(x: s * 0.40, y: s * 0.27))
    ctx.addLine(to: CGPoint(x: s * 0.83, y: s * 0.73))
    ctx.strokePath()
    guard let image = ctx.makeImage() else { return nil }
    return NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])
}

try? FileManager.default.createDirectory(atPath: outDir, withIntermediateDirectories: true)

for s in sizes {
    guard let data = render(s) else { continue }
    try? data.write(to: URL(fileURLWithPath: outDir).appendingPathComponent("icon_\(s)x\(s).png"))
    if s <= 512, let big = render(s * 2) {
        try? big.write(to: URL(fileURLWithPath: outDir).appendingPathComponent("icon_\(s)x\(s)@2x.png"))
    }
    print("wrote \(s)")
}
for (name, px) in [("status-check.png", 36), ("status-check@2x.png", 72)] {
    if let data = renderCheck(px) {
        try? data.write(to: URL(fileURLWithPath: outDir).appendingPathComponent(name))
    }
}
