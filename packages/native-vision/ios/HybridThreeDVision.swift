//
//  HybridThreeDVision.swift
//  ThreeDVision
//
//  iOS implementation of the ThreeDVision Nitro module.
//  - segmentSubject: Apple Vision "lift subject from background"
//    (VNGenerateForegroundInstanceMaskRequest, iOS 17+). On iOS 15/16 it returns
//    a saliency box instead, which the C++ fallback segmentation uses as a hint.
//  - Live detection on iOS needs no custom code: VisionCamera's
//    useObjectOutput({ types: ['salient-object'] }) wraps AVFoundation's detector.
//

import Foundation
import NitroModules
import VisionCamera

class HybridThreeDVision: HybridThreeDVisionSpec {
  var subjectEngine: String {
    #if targetEnvironment(simulator)
      // The foreground-instance model needs the Neural Engine; simulators fall back to C++.
      return "none"
    #else
      if #available(iOS 17.0, *) { return "apple-vision" }
      return "none"
    #endif
  }

  var hasObjectDetectorOutput: Bool { false }

  private let motion = CameraMotion()

  var hasMotion: Bool { motion.available }

  func startMotion() throws {
    motion.start()
  }

  func stopMotion() throws {
    motion.stop()
  }

  func getCameraPose() throws -> CameraPose? {
    motion.pose
  }

  func segmentSubject(photoPath: String, maskPath: String, maxSide: Double) throws -> Promise<SubjectMaskResult> {
    let engine = subjectEngine
    let side = max(256, min(4096, Int(maxSide)))
    return Promise.parallel(DispatchQueue.global(qos: .userInitiated)) {
      try SubjectSegmentation.run(photoPath: photoPath, maskPath: maskPath, maxSide: side, engine: engine)
    }
  }

  func createObjectDetectorOutput(options: ObjectDetectorOutputOptions) throws -> any HybridCameraOutputSpec {
    throw RuntimeError.error(
      withMessage:
        "createObjectDetectorOutput() is Android-only. On iOS use VisionCamera's useObjectOutput({ types: ['salient-object'] })."
    )
  }
}
