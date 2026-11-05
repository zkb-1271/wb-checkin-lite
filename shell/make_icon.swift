// 生成纯黑白打勾图标：白底圆角方块 + 黑色勾，无渐变、无描边装饰
import AppKit

let sizes = [16, 32, 64, 128, 256, 512, 1024]
let outDir = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "."

func render(_ px: Int) -> Data? {
    let size = CGFloat(px)
    guard let ctx = CGContext(
        data: nil, width: px, height: px, bitsPerComponent: 8, bytesPerRow: 0,
        space: CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else { return nil }

    ctx.setAllowsAntialiasing(true)
    ctx.interpolationQuality = .high

    // 圆角方块底：近白，给一点点边线保证在浅色桌面上也立得住
    let inset = size * 0.055
    let rect = CGRect(x: inset, y: inset, width: size - inset * 2, height: size - inset * 2)
    let radius = rect.width * 0.225
    let path = CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil)

    ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
    ctx.addPath(path)
    ctx.fillPath()

    ctx.setStrokeColor(CGColor(red: 0.09, green: 0.09, blue: 0.11, alpha: 1))
    ctx.setLineWidth(max(1, size * 0.006))
    ctx.addPath(path)
    ctx.strokePath()

    // 打勾：两段折线，圆头圆角
    let w = rect.width
    let p1 = CGPoint(x: rect.minX + w * 0.235, y: rect.minY + w * 0.505)
    let p2 = CGPoint(x: rect.minX + w * 0.435, y: rect.minY + w * 0.30)
    let p3 = CGPoint(x: rect.minX + w * 0.775, y: rect.minY + w * 0.705)

    ctx.setStrokeColor(CGColor(red: 0.09, green: 0.09, blue: 0.11, alpha: 1))
    ctx.setLineWidth(w * 0.088)
    ctx.setLineCap(.round)
    ctx.setLineJoin(.round)
    ctx.move(to: p1)
    ctx.addLine(to: p2)
    ctx.addLine(to: p3)
    ctx.strokePath()

    guard let image = ctx.makeImage() else { return nil }
    let rep = NSBitmapImageRep(cgImage: image)
    return rep.representation(using: .png, properties: [:])
}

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
    let url = URL(fileURLWithPath: outDir).appendingPathComponent("icon_\(s)x\(s).png")
    try? data.write(to: url)
    // @2x 变体
    if s >= 16 && s <= 512 {
        let big = render(s * 2)
        if let big {
            let u2 = URL(fileURLWithPath: outDir).appendingPathComponent("icon_\(s)x\(s)@2x.png")
            try? big.write(to: u2)
        }
    }
    print("wrote \(s)")
}

// 菜单栏模板图：黑勾透明底，系统按菜单栏深浅自动反色
for (name, px) in [("status-check.png", 36), ("status-check@2x.png", 72)] {
    if let data = renderCheck(px) {
        try? data.write(to: URL(fileURLWithPath: outDir).appendingPathComponent(name))
        print("wrote \(name)")
    }
}
