//
//  CameraMotion.swift
//  ThreeDVision
//
//  Which way the back camera points, from CoreMotion device motion (gyro +
//  accelerometer, reference frame with an arbitrary heading zero and z vertical).
//  Only differences between photos matter, so no compass is needed.
//

import CoreMotion
import Foundation

final class CameraMotion {
  private let manager = CMMotionManager()
  private let queue = OperationQueue()
  private let lock = NSLock()
  private var latest: CameraPose?
  private var session = 0

  var available: Bool { manager.isDeviceMotionAvailable }

  var pose: CameraPose? {
    lock.lock()
    defer { lock.unlock() }
    return latest
  }

  func start() {
    guard available, !manager.isDeviceMotionActive else { return }
    lock.lock()
    session += 1
    latest = nil
    let current = Double(session)
    lock.unlock()
    queue.maxConcurrentOperationCount = 1
    manager.deviceMotionUpdateInterval = 1.0 / 30.0
    manager.startDeviceMotionUpdates(using: .xArbitraryZVertical, to: queue) { [weak self] motion, _ in
      guard let self, let motion else { return }
      let pose = CameraMotion.pose(from: motion, session: current)
      self.lock.lock()
      self.latest = pose
      self.lock.unlock()
    }
  }

  func stop() {
    guard manager.isDeviceMotionActive else { return }
    manager.stopDeviceMotionUpdates()
    lock.lock()
    latest = nil
    lock.unlock()
  }

  /// The back camera looks along device −z.
  static func pose(from motion: CMDeviceMotion, session: Double) -> CameraPose {
    let g = motion.gravity // device frame, points down, |g| ≈ 1
    // Tilt from gravity alone: sin(elevation) = camera · up = (0,0,−1)·(−g) = g.z.
    let pitch = asin(max(-1, min(1, g.z))) * 180 / .pi

    // Heading: camera direction in the reference frame. Apple's docs don't say which
    // way rotationMatrix maps, so pick the reading whose "down" matches gravity.
    let m = motion.attitude.rotationMatrix
    let downIfColumn = (-m.m13, -m.m23, -m.m33) // if v_device = M · v_ref
    let downIfRow = (-m.m31, -m.m32, -m.m33) // if v_ref = M · v_device
    let errColumn = abs(downIfColumn.0 - g.x) + abs(downIfColumn.1 - g.y) + abs(downIfColumn.2 - g.z)
    let errRow = abs(downIfRow.0 - g.x) + abs(downIfRow.1 - g.y) + abs(downIfRow.2 - g.z)
    // Camera (0,0,−1) in the reference frame: −(third row) for M mapping ref→device, −(third column) otherwise.
    let (x, y) = errColumn <= errRow ? (-m.m31, -m.m32) : (-m.m13, -m.m23)
    var heading = atan2(x, y) * 180 / .pi
    if heading < 0 { heading += 360 }
    return CameraPose(heading: heading, pitch: pitch, session: session)
  }
}
