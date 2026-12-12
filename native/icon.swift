// Build from the project root using: swift native/icon.swift
// Generates every standard macOS scale directly from the same vector paths.
import CoreGraphics
import Foundation
import ImageIO

let colors = CGColorSpace(name: CGColorSpace.sRGB)!
func ink(_ rgb: Int, alpha: CGFloat = 1) -> CGColor {
    CGColor(colorSpace: colors, components: [
        CGFloat(rgb >> 16 & 255) / 255,
        CGFloat(rgb >> 8 & 255) / 255,
        CGFloat(rgb & 255) / 255, alpha
    ])!
}

func square(inset d: CGFloat = 0) -> CGPath {
    let edge = 100 + d
    let r = 1024 - edge
    let path = CGMutablePath()
    // Smooth change of curvature between the straight edges and the corner arc.
    let a: CGFloat = 370
    let b: CGFloat = 247 + d * 0.4
    let c: CGFloat = 204 + d * 0.5
    let e: CGFloat = 154 + d * 0.71
    let f: CGFloat = 2*e-c
    path.move(to: CGPoint(x: a, y: edge))
    for turn in 0..<4 {
        let t = CGAffineTransform(translationX: 512, y: 512)
            .rotated(by: CGFloat(turn) * .pi / 2)
            .translatedBy(x: -512, y: -512)
        path.addLine(to: CGPoint(x: 1024-a, y: edge), transform: t)
        path.addCurve(to: CGPoint(x: 1024-e, y: e),
                      control1: CGPoint(x: 1024-b, y: edge),
                      control2: CGPoint(x: 1024-c, y: f), transform: t)
        path.addCurve(to: CGPoint(x: r, y: a),
                      control1: CGPoint(x: 1024-f, y: c),
                      control2: CGPoint(x: r, y: b), transform: t)
    }
    path.closeSubpath()
    return path
}

func bassClef() -> CGPath {
    let clef = CGMutablePath()
    func curve(_ x: CGFloat, _ y: CGFloat, _ u: CGFloat, _ v: CGFloat,
               _ endX: CGFloat, _ endY: CGFloat) {
        clef.addCurve(to: CGPoint(x: endX, y: endY),
                      control1: CGPoint(x: x, y: y),
                      control2: CGPoint(x: u, y: v))
    }
    // A broad descending stroke and a short, round inner terminal.
    clef.move(to: CGPoint(x: 240, y: 768))
    curve(357, 704, 504, 586, 504, 412)
    curve(504, 322, 467, 272, 401, 272)
    curve(335, 272, 288, 318, 286, 369)
    curve(301, 351, 324, 343, 346, 343)
    curve(391, 343, 421, 377, 421, 421)
    curve(421, 467, 385, 507, 335, 507)
    curve(279, 507, 242, 462, 242, 396)
    curve(242, 297, 328, 228, 432, 228)
    curve(551, 228, 643, 308, 643, 421)
    curve(643, 602, 435, 743, 253, 800)
    curve(230, 807, 219, 779, 240, 768)
    clef.closeSubpath()
    for y in [331, 507] {
        clef.addEllipse(in: CGRect(x: 692, y: y-48, width: 96, height: 96))
    }
    return clef
}

func render(_ pixels: Int) -> CGImage {
    let factor = CGFloat(pixels) / 1024
    let ctx = CGContext(data: nil, width: pixels, height: pixels, bitsPerComponent: 8,
                        bytesPerRow: pixels * 4, space: colors,
                        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    ctx.translateBy(x: 0, y: CGFloat(pixels))
    ctx.scaleBy(x: factor, y: -factor)
    func fill(_ shape: CGPath, _ color: CGColor) {
        ctx.addPath(shape)
        ctx.setFillColor(color)
        ctx.fillPath()
    }
    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: 0, height: -12*factor), blur: 20*factor,
                  color: ink(0x321f00, alpha: 0.28))
    fill(square(), ink(0xcf992e))
    ctx.restoreGState()
    ctx.saveGState()
    ctx.addPath(square(inset: 3))
    ctx.clip()
    let soft = CGGradient(colorsSpace: colors,
                          colors: [ink(0xffe083), ink(0xf3c855), ink(0xf1ba39)] as CFArray,
                          locations: [0, 0.54, 1])!
    ctx.drawLinearGradient(soft, start: CGPoint(x: 460, y: 100),
                           end: CGPoint(x: 540, y: 924), options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
    ctx.restoreGState()
    ctx.saveGState()
    ctx.addPath(square(inset: 5))
    ctx.setLineWidth(4)
    ctx.setStrokeColor(ink(0xfff9d1, alpha: 0.44))
    ctx.strokePath()
    ctx.restoreGState()
    ctx.saveGState()
    ctx.translateBy(x: 0, y: 22)
    ctx.setShadow(offset: CGSize(width: 0, height: -2*factor), blur: 2*factor,
                  color: ink(0xffefb7, alpha: 0.78))
    fill(bassClef(), ink(0x1d1d1a))
    ctx.restoreGState()
    return ctx.makeImage()!
}

let fm = FileManager.default
let dir = fm.temporaryDirectory.appendingPathComponent("Bassline-\(UUID().uuidString).iconset")
try fm.createDirectory(at: dir, withIntermediateDirectories: true)
defer { try? fm.removeItem(at: dir) }
for size in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let file = "icon_\(size)x\(size)\(scale == 2 ? "@2x" : "").png"
        let url = dir.appendingPathComponent(file)
        let target = CGImageDestinationCreateWithURL(url as CFURL, "public.png" as CFString, 1, nil)!
        CGImageDestinationAddImage(target, render(size*scale), nil)
        precondition(CGImageDestinationFinalize(target))
    }
}
let tool = Process()
tool.executableURL = URL(fileURLWithPath: "/usr/bin/iconutil")
tool.arguments = ["-c", "icns", dir.path, "-o", "native/Bassline.icns"]
try tool.run()
tool.waitUntilExit()
exit(tool.terminationStatus)
