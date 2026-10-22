package com.margelo.nitro.threedvision

import androidx.annotation.Keep
import com.facebook.proguard.annotations.DoNotStrip
import com.margelo.nitro.NitroModules
import com.margelo.nitro.camera.HybridCameraOutputSpec
import com.margelo.nitro.core.Promise

/**
 * Android implementation of the ThreeDVision Nitro module (Google ML Kit, on device).
 * - segmentSubject: ML Kit Subject Segmentation (model via Google Play services).
 * - createObjectDetectorOutput: ML Kit Object Detection on CameraX frames.
 * - getCameraPose: camera heading + tilt from the rotation sensor (angle-aware capture).
 */
@DoNotStrip
@Keep
class HybridThreeDVision : HybridThreeDVisionSpec() {
  // Devices without Google Play services fail inside segmentSubject() and the
  // JS side falls back to the C++ segmentation, so we don't probe here.
  override val subjectEngine: String = "mlkit"

  override val hasObjectDetectorOutput: Boolean = true

  private val motion: CameraMotion? by lazy { NitroModules.applicationContext?.let { CameraMotion(it) } }

  override val hasMotion: Boolean get() = motion?.available == true

  override fun startMotion() {
    motion?.start()
  }

  override fun stopMotion() {
    motion?.stop()
  }

  override fun getCameraPose(): CameraPose? = motion?.pose

  override fun segmentSubject(photoPath: String, maskPath: String, maxSide: Double): Promise<SubjectMaskResult> =
    Promise.parallel {
      SubjectSegmentationRunner.run(photoPath, maskPath, maxSide.toInt().coerceIn(256, 4096), subjectEngine)
    }

  override fun createObjectDetectorOutput(options: ObjectDetectorOutputOptions): HybridCameraOutputSpec =
    HybridObjectDetectorOutput(options)
}
