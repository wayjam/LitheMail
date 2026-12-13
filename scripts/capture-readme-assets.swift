#!/usr/bin/env swift
// Generates real 2x Retina Light + Dark composite showcases for README.md
// from the static demo bundle (`pnpm build:demo && swift scripts/capture-readme-assets.swift`).

import AppKit
import CoreGraphics
import Foundation
import WebKit

struct CaptureJob {
  let name: String
  let width: CGFloat
  let height: CGFloat
  let theme: String
  let script: String
}

let cwd = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
let distDir = cwd.appendingPathComponent("dist").standardizedFileURL
let assetsDir = cwd.appendingPathComponent("docs/assets").standardizedFileURL
let tmpDir = FileManager.default.temporaryDirectory.appendingPathComponent("lithemail_readme_shots")

guard FileManager.default.fileExists(atPath: distDir.appendingPathComponent("index.html").path) else {
  fputs("Error: dist/index.html not found. Run `pnpm build:demo` first.\n", stderr)
  exit(1)
}
try? FileManager.default.createDirectory(at: tmpDir, withIntermediateDirectories: true)
try? FileManager.default.createDirectory(at: assetsDir, withIntermediateDirectories: true)

// MARK: - In-Memory Local Scheme Handler (No HTTP Server Needed)

class DistSchemeHandler: NSObject, WKURLSchemeHandler {
  let root: URL
  init(root: URL) { self.root = root }

  func mimeType(for ext: String) -> String {
    switch ext.lowercased() {
    case "html": return "text/html; charset=utf-8"
    case "js", "mjs": return "application/javascript; charset=utf-8"
    case "css": return "text/css; charset=utf-8"
    case "svg": return "image/svg+xml"
    case "png": return "image/png"
    case "jpg", "jpeg": return "image/jpeg"
    case "woff2": return "font/woff2"
    case "woff": return "font/woff"
    case "json", "webmanifest": return "application/json; charset=utf-8"
    default: return "application/octet-stream"
    }
  }

  func webView(_ webView: WKWebView, start urlSchemeTask: WKURLSchemeTask) {
    guard let url = urlSchemeTask.request.url else {
      urlSchemeTask.didFailWithError(NSError(domain: "Dist", code: 400))
      return
    }
    var relPath = url.path
    if relPath.isEmpty || relPath == "/" { relPath = "/index.html" }
    while relPath.hasPrefix("/") { relPath.removeFirst() }
    var fileURL = root.appendingPathComponent(relPath).standardizedFileURL
    if !FileManager.default.fileExists(atPath: fileURL.path) {
      fileURL = root.appendingPathComponent("index.html")
    }
    guard let data = try? Data(contentsOf: fileURL) else {
      urlSchemeTask.didFailWithError(NSError(domain: "Dist", code: 404))
      return
    }
    let headers: [String: String] = [
      "Content-Type": mimeType(for: fileURL.pathExtension),
      "Content-Length": "\(data.count)",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "no-cache"
    ]
    let response = HTTPURLResponse(
      url: url,
      statusCode: 200,
      httpVersion: "HTTP/1.1",
      headerFields: headers
    )!
    urlSchemeTask.didReceive(response)
    urlSchemeTask.didReceive(data)
    urlSchemeTask.didFinish()
  }

  func webView(_ webView: WKWebView, stop urlSchemeTask: WKURLSchemeTask) {}
}

// MARK: - CoreGraphics Studio Compositor

func loadCGImage(named name: String) -> CGImage? {
  let url = tmpDir.appendingPathComponent("\(name).png")
  guard let src = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
  return CGImageSourceCreateImageAtIndex(src, 0, nil)
}

func makeContext(width: Int, height: Int) -> CGContext {
  let cs = CGColorSpaceCreateDeviceRGB()
  let ctx = CGContext(
    data: nil,
    width: width,
    height: height,
    bitsPerComponent: 8,
    bytesPerRow: 0,
    space: cs,
    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
  )!
  ctx.interpolationQuality = .high
  ctx.setAllowsAntialiasing(true)
  ctx.setShouldAntialias(true)
  return ctx
}

func savePNG(_ ctx: CGContext, to filename: String) {
  guard let img = ctx.makeImage() else { return }
  let url = assetsDir.appendingPathComponent(filename)
  guard let dest = CGImageDestinationCreateWithURL(url as CFURL, "public.png" as CFString, 1, nil) else {
    fputs("Failed to create PNG destination for \(filename)\n", stderr)
    return
  }
  CGImageDestinationAddImage(dest, img, nil)
  if CGImageDestinationFinalize(dest) {
    print("Saved docs/assets/\(filename) (\(img.width)x\(img.height))")
  }
}

func drawBackdrop(_ ctx: CGContext, width: CGFloat, height: CGFloat, lightLeft: Bool = true) {
  let cs = CGColorSpaceCreateDeviceRGB()
  let leftColors: [CGFloat] = lightLeft
    ? [0.945, 0.941, 0.925, 1.0]
    : [0.095, 0.095, 0.090, 1.0]
  let rightColors: [CGFloat] = lightLeft
    ? [0.095, 0.095, 0.090, 1.0]
    : [0.945, 0.941, 0.925, 1.0]
  let comps = leftColors + rightColors
  let locs: [CGFloat] = [0.22, 0.78]
  if let grad = CGGradient(colorSpace: cs, colorComponents: comps, locations: locs, count: 2) {
    ctx.drawLinearGradient(
      grad,
      start: CGPoint(x: 0, y: height),
      end: CGPoint(x: width, y: 0),
      options: [.drawsBeforeStartLocation, .drawsAfterEndLocation]
    )
  }
}

func drawRoundedCard(
  _ ctx: CGContext,
  image: CGImage,
  rect: CGRect,
  radius: CGFloat,
  borderColor: CGColor,
  shadowAlpha: CGFloat = 0.28,
  shadowBlur: CGFloat = 46
) {
  let path = CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil)

  ctx.saveGState()
  ctx.setShadow(
    offset: CGSize(width: 0, height: -18),
    blur: shadowBlur,
    color: CGColor(red: 0, green: 0, blue: 0, alpha: shadowAlpha)
  )
  ctx.setFillColor(CGColor(red: 0.1, green: 0.1, blue: 0.1, alpha: 1))
  ctx.addPath(path)
  ctx.fillPath()
  ctx.restoreGState()

  ctx.saveGState()
  ctx.addPath(path)
  ctx.clip()
  ctx.draw(image, in: rect)
  ctx.restoreGState()

  ctx.saveGState()
  ctx.addPath(path)
  ctx.setStrokeColor(borderColor)
  ctx.setLineWidth(2.0)
  ctx.strokePath()
  ctx.restoreGState()
}

func drawPillLabel(
  _ ctx: CGContext,
  text: String,
  origin: CGPoint,
  darkPill: Bool
) {
  let font = NSFont.systemFont(ofSize: 22, weight: .medium)
  let fg = darkPill
    ? NSColor(red: 0.95, green: 0.95, blue: 0.93, alpha: 0.95)
    : NSColor(red: 0.12, green: 0.12, blue: 0.11, alpha: 0.92)
  let attrs: [NSAttributedString.Key: Any] = [
    .font: font,
    .foregroundColor: fg
  ]
  let str = NSAttributedString(string: text, attributes: attrs)
  let size = str.size()
  let padX: CGFloat = 18
  let padY: CGFloat = 8
  let pillRect = CGRect(
    x: origin.x,
    y: origin.y,
    width: size.width + padX * 2,
    height: size.height + padY * 2
  )
  let path = CGPath(
    roundedRect: pillRect,
    cornerWidth: pillRect.height / 2,
    cornerHeight: pillRect.height / 2,
    transform: nil
  )
  ctx.saveGState()
  let bg = darkPill
    ? CGColor(red: 0.10, green: 0.10, blue: 0.095, alpha: 0.86)
    : CGColor(red: 0.99, green: 0.99, blue: 0.98, alpha: 0.90)
  let border = darkPill
    ? CGColor(red: 1, green: 1, blue: 1, alpha: 0.16)
    : CGColor(red: 0, green: 0, blue: 0, alpha: 0.12)
  ctx.setFillColor(bg)
  ctx.addPath(path)
  ctx.fillPath()
  ctx.setStrokeColor(border)
  ctx.setLineWidth(1.5)
  ctx.addPath(path)
  ctx.strokePath()
  ctx.restoreGState()

  let prev = NSGraphicsContext.current
  NSGraphicsContext.current = NSGraphicsContext(cgContext: ctx, flipped: false)
  str.draw(at: NSPoint(x: pillRect.minX + padX, y: pillRect.minY + padY - 1))
  NSGraphicsContext.current = prev
}

func composeAll() {
  // 1. Hero Inbox: 50/50 Diagonal Light + Dark Split
  if let lightImg = loadCGImage(named: "inbox_light"),
     let darkImg = loadCGImage(named: "inbox_dark") {
    let w: CGFloat = 2400
    let h: CGFloat = 1480
    let ctx = makeContext(width: Int(w), height: Int(h))
    drawBackdrop(ctx, width: w, height: h, lightLeft: true)

    let cardW: CGFloat = 2176
    let cardH: CGFloat = 1360
    let cardRect = CGRect(x: (w - cardW) / 2, y: (h - cardH) / 2, width: cardW, height: cardH)
    let radius: CGFloat = 28
    let cardPath = CGPath(roundedRect: cardRect, cornerWidth: radius, cornerHeight: radius, transform: nil)

    // Drop shadow under unified window
    ctx.saveGState()
    ctx.setShadow(
      offset: CGSize(width: 0, height: -22),
      blur: 56,
      color: CGColor(red: 0, green: 0, blue: 0, alpha: 0.30)
    )
    ctx.setFillColor(CGColor(red: 0.1, green: 0.1, blue: 0.1, alpha: 1))
    ctx.addPath(cardPath)
    ctx.fillPath()
    ctx.restoreGState()

    // Diagonal split coordinates across center
    let topX = w * 0.54
    let botX = w * 0.46

    // Left (Light)
    ctx.saveGState()
    ctx.addPath(cardPath)
    ctx.clip()
    let leftPoly = CGMutablePath()
    leftPoly.move(to: CGPoint(x: 0, y: 0))
    leftPoly.addLine(to: CGPoint(x: botX, y: 0))
    leftPoly.addLine(to: CGPoint(x: topX, y: h))
    leftPoly.addLine(to: CGPoint(x: 0, y: h))
    leftPoly.closeSubpath()
    ctx.addPath(leftPoly)
    ctx.clip()
    ctx.draw(lightImg, in: cardRect)
    ctx.restoreGState()

    // Right (Dark)
    ctx.saveGState()
    ctx.addPath(cardPath)
    ctx.clip()
    let rightPoly = CGMutablePath()
    rightPoly.move(to: CGPoint(x: botX, y: 0))
    rightPoly.addLine(to: CGPoint(x: w, y: 0))
    rightPoly.addLine(to: CGPoint(x: w, y: h))
    rightPoly.addLine(to: CGPoint(x: topX, y: h))
    rightPoly.closeSubpath()
    ctx.addPath(rightPoly)
    ctx.clip()
    ctx.draw(darkImg, in: cardRect)
    ctx.restoreGState()

    // Crisp diagonal divider line inside card
    ctx.saveGState()
    ctx.addPath(cardPath)
    ctx.clip()
    ctx.setStrokeColor(CGColor(red: 1, green: 1, blue: 1, alpha: 0.55))
    ctx.setLineWidth(3.0)
    ctx.move(to: CGPoint(x: botX, y: cardRect.minY))
    ctx.addLine(to: CGPoint(x: topX, y: cardRect.maxY))
    ctx.strokePath()
    ctx.restoreGState()

    // Outer subtle border
    ctx.saveGState()
    ctx.addPath(cardPath)
    ctx.setStrokeColor(CGColor(red: 1, green: 1, blue: 1, alpha: 0.18))
    ctx.setLineWidth(2.0)
    ctx.strokePath()
    ctx.restoreGState()

    drawPillLabel(ctx, text: "Light", origin: CGPoint(x: cardRect.minX + 26, y: cardRect.minY + 24), darkPill: false)
    drawPillLabel(ctx, text: "Dark", origin: CGPoint(x: cardRect.maxX - 112, y: cardRect.minY + 24), darkPill: true)

    savePNG(ctx, to: "hero-inbox.png")
  }

  // 2. Burner Workbench (Light Desktop) + Responsive Mobile (Dark Phone)
  if let tempImg = loadCGImage(named: "temp_light"),
     let mobileImg = loadCGImage(named: "mobile_dark") {
    let w: CGFloat = 2400
    let h: CGFloat = 1380
    let ctx = makeContext(width: Int(w), height: Int(h))
    drawBackdrop(ctx, width: w, height: h, lightLeft: true)

    let desktopRect = CGRect(x: 96, y: 154, width: 1792, height: 1120)
    drawRoundedCard(
      ctx,
      image: tempImg,
      rect: desktopRect,
      radius: 24,
      borderColor: CGColor(red: 0, green: 0, blue: 0, alpha: 0.12),
      shadowAlpha: 0.24,
      shadowBlur: 44
    )

    // Phone bezel + Dark mobile screenshot overlapping bottom-right
    let phoneW: CGFloat = 532
    let phoneH: CGFloat = 1150
    let phoneRect = CGRect(x: w - phoneW - 96, y: 92, width: phoneW, height: phoneH)
    let bezelRect = phoneRect.insetBy(dx: -12, dy: -12)
    let bezelPath = CGPath(roundedRect: bezelRect, cornerWidth: 56, cornerHeight: 56, transform: nil)

    ctx.saveGState()
    ctx.setShadow(
      offset: CGSize(width: -10, height: -22),
      blur: 56,
      color: CGColor(red: 0, green: 0, blue: 0, alpha: 0.42)
    )
    ctx.setFillColor(CGColor(red: 0.12, green: 0.12, blue: 0.115, alpha: 1.0))
    ctx.addPath(bezelPath)
    ctx.fillPath()
    ctx.restoreGState()

    drawRoundedCard(
      ctx,
      image: mobileImg,
      rect: phoneRect,
      radius: 44,
      borderColor: CGColor(red: 1, green: 1, blue: 1, alpha: 0.14),
      shadowAlpha: 0.0,
      shadowBlur: 0
    )

    ctx.saveGState()
    ctx.addPath(bezelPath)
    ctx.setStrokeColor(CGColor(red: 1, green: 1, blue: 1, alpha: 0.18))
    ctx.setLineWidth(2.0)
    ctx.strokePath()
    ctx.restoreGState()

    drawPillLabel(ctx, text: "Light · Burner Workbench", origin: CGPoint(x: desktopRect.minX + 24, y: desktopRect.minY + 22), darkPill: false)
    drawPillLabel(ctx, text: "Dark · Mobile", origin: CGPoint(x: phoneRect.minX + 24, y: phoneRect.minY + 22), darkPill: true)

    savePNG(ctx, to: "feature-burner-mobile.png")
  }

  // 3. Settings MCP (Light) + Settings Aliases (Dark) Staggered Collage
  if let mcpImg = loadCGImage(named: "mcp_light"),
     let aliasesImg = loadCGImage(named: "aliases_dark") {
    let w: CGFloat = 2400
    let h: CGFloat = 1380
    let ctx = makeContext(width: Int(w), height: Int(h))
    drawBackdrop(ctx, width: w, height: h, lightLeft: true)

    let cardW: CGFloat = 1380
    let cardH: CGFloat = 862
    let lightRect = CGRect(x: 92, y: h - cardH - 96, width: cardW, height: cardH)
    let darkRect = CGRect(x: w - cardW - 92, y: 96, width: cardW, height: cardH)

    drawRoundedCard(
      ctx,
      image: mcpImg,
      rect: lightRect,
      radius: 24,
      borderColor: CGColor(red: 0, green: 0, blue: 0, alpha: 0.12),
      shadowAlpha: 0.22,
      shadowBlur: 40
    )
    drawRoundedCard(
      ctx,
      image: aliasesImg,
      rect: darkRect,
      radius: 24,
      borderColor: CGColor(red: 1, green: 1, blue: 1, alpha: 0.16),
      shadowAlpha: 0.38,
      shadowBlur: 54
    )

    drawPillLabel(ctx, text: "Light · MCP Server", origin: CGPoint(x: lightRect.minX + 24, y: lightRect.minY + 22), darkPill: false)
    drawPillLabel(ctx, text: "Dark · Multi-Domain Aliases", origin: CGPoint(x: darkRect.maxX - 318, y: darkRect.minY + 22), darkPill: true)

    savePNG(ctx, to: "feature-mcp-aliases.png")
  }
}

// MARK: - Capture Runner

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)

class CaptureDelegate: NSObject, WKNavigationDelegate {
  let webView: WKWebView
  let window: NSWindow
  var jobs: [CaptureJob]
  var index = 0
  var loggedIn = false

  init(webView: WKWebView, window: NSWindow, jobs: [CaptureJob]) {
    self.webView = webView
    self.window = window
    self.jobs = jobs
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    if !loggedIn {
      loggedIn = true
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) {
        self.performLogin()
      }
    }
  }

  func performLogin() {
    let loginJS = """
    (async () => {
      const setVal = (el, val) => {
        if (!el) return;
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
        setter ? setter.call(el, val) : (el.value = val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      const emailInput = document.querySelector('input[type="email"], input[name="email"], input[autocomplete="username"], input[type="text"]');
      const passInput = document.querySelector('input[type="password"]');
      if (emailInput && passInput) {
        setVal(emailInput, 'demo@example.com');
        setVal(passInput, 'demo');
        await new Promise(r => setTimeout(r, 120));
        const btn = document.querySelector('button[type="submit"]');
        if (btn) btn.click();
        return 'submitted';
      }
      return 'already-in';
    })();
    """
    webView.evaluateJavaScript(loginJS) { _, err in
      if let err = err { fputs("Login JS error: \(err)\n", stderr) }
      DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) {
        self.runNextJob()
      }
    }
  }

  func runNextJob() {
    if index >= jobs.count {
      composeAll()
      try? FileManager.default.removeItem(at: tmpDir)
      NSApp.terminate(nil)
      return
    }
    let job = jobs[index]
    index += 1

    let frame = NSRect(x: 0, y: 0, width: job.width, height: job.height)
    window.setContentSize(frame.size)
    webView.frame = frame

    let js = """
    (async () => {
      document.documentElement.dataset.theme = '\(job.theme)';
      try { localStorage.setItem('lithemail.theme', '\(job.theme)'); } catch {}
      \(job.script)
    })();
    """

    webView.evaluateJavaScript(js) { _, err in
      if let err = err { fputs("Job \(job.name) JS error: \(err)\n", stderr) }
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.75) {
        let config = WKSnapshotConfiguration()
        config.rect = NSRect(x: 0, y: 0, width: job.width, height: job.height)
        config.snapshotWidth = NSNumber(value: Double(job.width * 2))
        self.webView.takeSnapshot(with: config) { image, snapErr in
          if let snapErr = snapErr {
            fputs("Snapshot \(job.name) error: \(snapErr)\n", stderr)
          } else if let image = image,
                    let tiff = image.tiffRepresentation,
                    let rep = NSBitmapImageRep(data: tiff),
                    let png = rep.representation(using: .png, properties: [:]) {
            let fileURL = tmpDir.appendingPathComponent("\(job.name).png")
            try? png.write(to: fileURL)
            print("Captured \(job.name) (\(rep.pixelsWide)x\(rep.pixelsHigh))")
          }
          self.runNextJob()
        }
      }
    }
  }
}

let jobs: [CaptureJob] = [
  CaptureJob(
    name: "inbox_light",
    width: 1280,
    height: 800,
    theme: "light",
    script: """
      const closeSettings = document.querySelector('.sp-back-inbox-btn');
      if (closeSettings) closeSettings.click();
      await new Promise(r => setTimeout(r, 150));
      const firstRow = document.querySelector('[data-mail-id="demo-1"] .message-row');
      if (firstRow) firstRow.click();
    """
  ),
  CaptureJob(
    name: "inbox_dark",
    width: 1280,
    height: 800,
    theme: "dark",
    script: """
      const firstRow = document.querySelector('[data-mail-id="demo-1"] .message-row');
      if (firstRow) firstRow.click();
    """
  ),
  CaptureJob(
    name: "temp_light",
    width: 1280,
    height: 800,
    theme: "light",
    script: """
      const secondRow = document.querySelector('[data-mail-id="demo-2"] .message-row');
      if (secondRow) secondRow.click();
      await new Promise(r => setTimeout(r, 200));
      const tempBtn = document.querySelector('.nav-temp-btn');
      if (tempBtn && tempBtn.getAttribute('aria-expanded') !== 'true') tempBtn.click();
    """
  ),
  CaptureJob(
    name: "mcp_light",
    width: 1280,
    height: 800,
    theme: "light",
    script: """
      const tempBtn = document.querySelector('.nav-temp-btn');
      if (tempBtn && tempBtn.getAttribute('aria-expanded') === 'true') tempBtn.click();
      const settingsBtn = Array.from(document.querySelectorAll('.nav-footer-btn')).find(b => (b.textContent || '').includes('Settings'));
      if (settingsBtn) settingsBtn.click();
      await new Promise(r => setTimeout(r, 240));
      const mcpNav = Array.from(document.querySelectorAll('.sp-nav-item')).find(b => (b.textContent || '').trim() === 'MCP');
      if (mcpNav) mcpNav.click();
    """
  ),
  CaptureJob(
    name: "aliases_dark",
    width: 1280,
    height: 800,
    theme: "dark",
    script: """
      const aliasNav = Array.from(document.querySelectorAll('.sp-nav-item')).find(b => (b.textContent || '').trim() === 'Aliases');
      if (aliasNav) aliasNav.click();
    """
  ),
  CaptureJob(
    name: "mobile_dark",
    width: 390,
    height: 844,
    theme: "dark",
    script: """
      const backBtn = document.querySelector('.sp-back-inbox-btn, .settings-mobile-back');
      if (backBtn) backBtn.click();
      await new Promise(r => setTimeout(r, 240));
      const mobileBack = document.querySelector('.reader-toolbar .mobile-only');
      if (mobileBack) mobileBack.click();
    """
  )
]

let window = NSWindow(
  contentRect: NSRect(x: 0, y: 0, width: 1280, height: 800),
  styleMask: [.borderless],
  backing: .buffered,
  defer: false
)
let config = WKWebViewConfiguration()
config.setURLSchemeHandler(DistSchemeHandler(root: distDir), forURLScheme: "lithemail")
let webView = WKWebView(frame: NSRect(x: 0, y: 0, width: 1280, height: 800), configuration: config)
window.contentView = webView

let delegate = CaptureDelegate(webView: webView, window: window, jobs: jobs)
webView.navigationDelegate = delegate
webView.load(URLRequest(url: URL(string: "lithemail://app/")!))

app.run()
