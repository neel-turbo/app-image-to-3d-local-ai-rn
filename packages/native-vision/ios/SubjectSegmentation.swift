//
//  SubjectSegmentation.swift
//  ThreeDVision
//
//  Writes an 8-bit grayscale mask PNG (255 = object) of the photo's main
//  subject, in the photo's STORED pixel orientation — the same pixel grid the
//  C++ core decodes with stb_image — so masks and photos always line up.
//

import CoreGraphics
import CoreVideo
import Foundation
import ImageIO
import NitroModules
import Vision

enum SubjectSegmentation {
  static func run(photoPath: String, maskPath: String, maxSide: Int, engine: String) throws -> SubjectMaskResult {
    let started = CFAbsoluteTimeGetCurrent()
    func result(found: Bool = false, width: Int = 0, height: Int = 0, hint: CGRect = .zero, error: String = "")
      -> SubjectMaskResult
    {
      return SubjectMaskResult(
        engine: engine, found: found, width: Double(width), height: Double(height),
        hintX: Double(hint.minX), hintY: Double(hint.minY), hintWidth: Double(hint.width),
        hintHeight: Double(hint.height), ms: (CFAbsoluteTimeGetCurrent() - started) * 1000, error: error)
    }

    guard let image = loadStoredOrientation(path: photoPath, maxSide: maxSide) else {
      return result(error: "unreadable")
    }

    if #available(iOS 17.0, *), engine == "apple-vision" {
      let request = VNGenerateForegroundInstanceMaskRequest()
      // `.up`: we want the mask on the stored pixel grid, not the displayed one.
      let handler = VNImageRequestHandler(cgImage: image, orientation: .up, options: [:])
      do {
        try handler.perform([request])
      } catch {
        return result(hint: salientBox(image), error: "vision-failed: \(error.localizedDescription)")
      }
      guard let observation = request.results?.first, !observation.allInstances.isEmpty else {
        return result()  // Vision is confident there is no foreground object
      }
      let mask = try observation.generateScaledMaskForImage(
        forInstances: pickInstance(observation), from: handler)
      try writeGrayPNG(mask, to: maskPath)
      return result(found: true, width: CVPixelBufferGetWidth(mask), height: CVPixelBufferGetHeight(mask))
    }
    return result(hint: salientBox(image), error: "unsupported")
  }

  // MARK: - Helpers

  static func fileURL(_ pathOrUrl: String) -> URL {
    if pathOrUrl.hasPrefix("file://"), let url = URL(string: pathOrUrl) { return url }
    return URL(fileURLWithPath: pathOrUrl)
  }

  /// Downscaled decode WITHOUT applying EXIF orientation.
  static func loadStoredOrientation(path: String, maxSide: Int) -> CGImage? {
    guard let source = CGImageSourceCreateWithURL(fileURL(path) as CFURL, nil) else { return nil }
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceThumbnailMaxPixelSize: maxSide,
      kCGImageSourceCreateThumbnailWithTransform: false,
      kCGImageSourceShouldCacheImmediately: true,
    ]
    return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
  }

  /// The instance the photographer most likely means: large and near the centre
  /// (same scoring as the C++ selectSubject()).
  @available(iOS 17.0, *)
  static func pickInstance(_ observation: VNInstanceMaskObservation) -> IndexSet {
    let labels = observation.instanceMask
    CVPixelBufferLockBaseAddress(labels, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(labels, .readOnly) }
    let width = CVPixelBufferGetWidth(labels)
    let height = CVPixelBufferGetHeight(labels)
    let bytesPerRow = CVPixelBufferGetBytesPerRow(labels)
    guard width > 0, height > 0, let base = CVPixelBufferGetBaseAddress(labels) else {
      return observation.allInstances
    }
    var area: [Int: Double] = [:]
    var sumX: [Int: Double] = [:]
    var sumY: [Int: Double] = [:]
    for y in 0..<height {
      let row = base.advanced(by: y * bytesPerRow).assumingMemoryBound(to: UInt8.self)
      for x in 0..<width {
        let label = Int(row[x])
        if label == 0 { continue }
        area[label, default: 0] += 1
        sumX[label, default: 0] += Double(x)
        sumY[label, default: 0] += Double(y)
      }
    }
    var best = -1
    var bestScore = -1.0
    for (label, a) in area where observation.allInstances.contains(label) {
      let cx = (sumX[label] ?? 0) / a / Double(width)
      let cy = (sumY[label] ?? 0) / a / Double(height)
      let distance = hypot(cx - 0.5, cy - 0.5) / hypot(0.5, 0.5)
      let score = a * max(0.05, 1 - 0.6 * distance)
      if score > bestScore {
        bestScore = score
        best = label
      }
    }
    return best > 0 ? IndexSet(integer: best) : observation.allInstances
  }

  /// iOS 13+: coarse box of the most salient object, top-left origin.
  static func salientBox(_ image: CGImage) -> CGRect {
    let request = VNGenerateObjectnessBasedSaliencyImageRequest()
    let handler = VNImageRequestHandler(cgImage: image, orientation: .up, options: [:])
    guard (try? handler.perform([request])) != nil,
      let observation = request.results?.first,
      let objects = observation.salientObjects, !objects.isEmpty
    else { return .zero }
    let biggest = objects.max { $0.boundingBox.width * $0.boundingBox.height < $1.boundingBox.width * $1.boundingBox.height }!
    let box = biggest.boundingBox  // Vision: normalised, origin bottom-left
    return CGRect(x: box.minX, y: 1 - box.maxY, width: box.width, height: box.height)
  }

  /// Float (0..1) or 8-bit mask → 8-bit grayscale PNG.
  static func writeGrayPNG(_ buffer: CVPixelBuffer, to path: String) throws {
    CVPixelBufferLockBaseAddress(buffer, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(buffer, .readOnly) }
    let width = CVPixelBufferGetWidth(buffer)
    let height = CVPixelBufferGetHeight(buffer)
    let bytesPerRow = CVPixelBufferGetBytesPerRow(buffer)
    guard let base = CVPixelBufferGetBaseAddress(buffer) else {
      throw RuntimeError.error(withMessage: "Subject mask has no pixel data")
    }
    var bytes = [UInt8](repeating: 0, count: width * height)
    switch CVPixelBufferGetPixelFormatType(buffer) {
    case kCVPixelFormatType_OneComponent32Float:
      for y in 0..<height {
        let row = base.advanced(by: y * bytesPerRow).assumingMemoryBound(to: Float32.self)
        for x in 0..<width {
          let value = row[x]
          bytes[y * width + x] = value.isFinite ? UInt8(clamping: Int((value * 255).rounded())) : 0
        }
      }
    case kCVPixelFormatType_OneComponent8:
      for y in 0..<height {
        let row = base.advanced(by: y * bytesPerRow).assumingMemoryBound(to: UInt8.self)
        for x in 0..<width { bytes[y * width + x] = row[x] }
      }
    default:
      throw RuntimeError.error(withMessage: "Unexpected subject mask pixel format")
    }
    guard let provider = CGDataProvider(data: Data(bytes) as CFData),
      let gray = CGImage(
        width: width, height: height, bitsPerComponent: 8, bitsPerPixel: 8, bytesPerRow: width,
        space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.none.rawValue),
        provider: provider, decode: nil, shouldInterpolate: false, intent: .defaultIntent),
      let destination = CGImageDestinationCreateWithURL(fileURL(path) as CFURL, "public.png" as CFString, 1, nil)
    else {
      throw RuntimeError.error(withMessage: "Cannot create the subject mask PNG")
    }
    CGImageDestinationAddImage(destination, gray, nil)
    guard CGImageDestinationFinalize(destination) else {
      throw RuntimeError.error(withMessage: "Cannot write the subject mask to \(path)")
    }
  }
}
