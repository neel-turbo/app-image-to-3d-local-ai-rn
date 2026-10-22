package com.margelo.nitro.threedvision

import android.graphics.Matrix
import android.util.Size
import androidx.annotation.OptIn
import androidx.camera.core.ExperimentalGetImage
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.objects.DetectedObject
import com.google.mlkit.vision.objects.ObjectDetection
import com.google.mlkit.vision.objects.defaults.ObjectDetectorOptions
import com.margelo.nitro.camera.CameraOrientation
import com.margelo.nitro.camera.HybridCameraOutputSpec
import com.margelo.nitro.camera.MediaType
import com.margelo.nitro.camera.MirrorMode
import com.margelo.nitro.camera.extensions.converters.toSize
import com.margelo.nitro.camera.extensions.surfaceRotation
import com.margelo.nitro.camera.public.NativeCameraOutput
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * A VisionCamera CameraOutput that runs ML Kit object detection (stream mode,
 * most prominent object, no classification) on low-resolution CameraX frames
 * and reports boxes in VisionCamera camera space. Modelled on the official
 * react-native-vision-camera-barcode-scanner output.
 */
class HybridObjectDetectorOutput(
  private val options: ObjectDetectorOutputOptions,
) : HybridCameraOutputSpec(),
  ImageAnalysis.Analyzer,
  NativeCameraOutput {
  override val mediaType: MediaType = MediaType.VIDEO
  override var outputOrientation: CameraOrientation = CameraOrientation.UP
    get() = field
    set(value) {
      field = value
      imageAnalysis?.targetRotation = value.surfaceRotation
    }
  override val currentResolution: com.margelo.nitro.camera.Size?
    get() = imageAnalysis?.resolutionInfo?.resolution?.toSize()
  override val mirrorMode: MirrorMode = MirrorMode.AUTO

  private var imageAnalysis: ImageAnalysis? = null
  private val executor = Executors.newSingleThreadExecutor()
  private val detector =
    ObjectDetection.getClient(
      ObjectDetectorOptions
        .Builder()
        .setDetectorMode(ObjectDetectorOptions.STREAM_MODE)
        .build(),
    )
  private val isBusy = AtomicBoolean(false)
  private val minIntervalNs = (1_000_000_000.0 / options.maxFps.coerceIn(1.0, 30.0)).toLong()

  @Volatile private var lastRunNs = 0L

  // Detection needs few pixels; small frames keep it fast and cool.
  private val analysisResolution = Size(640, 480)

  override fun createUseCase(
    mirrorMode: MirrorMode,
    config: NativeCameraOutput.Config,
  ): NativeCameraOutput.PreparedUseCase {
    val resolutionSelector =
      ResolutionSelector
        .Builder()
        .setResolutionStrategy(
          ResolutionStrategy(analysisResolution, ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER),
        ).build()
    val imageAnalysis =
      ImageAnalysis
        .Builder()
        .setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_YUV_420_888)
        .setOutputImageRotationEnabled(false)
        .setResolutionSelector(resolutionSelector)
        .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
        .build()
    return NativeCameraOutput.PreparedUseCase(imageAnalysis, {
      this.imageAnalysis = imageAnalysis
      imageAnalysis.setAnalyzer(executor, this)
    })
  }

  override fun dispose() {
    super.dispose()
    detector.close()
    executor.shutdown()
  }

  @OptIn(ExperimentalGetImage::class)
  override fun analyze(imageProxy: ImageProxy) {
    val now = System.nanoTime()
    if (now - lastRunNs < minIntervalNs || !isBusy.compareAndSet(false, true)) {
      imageProxy.close()
      return
    }
    lastRunNs = now
    try {
      val mediaImage = imageProxy.image ?: throw Error("`ImageProxy` does not have an `Image`!")
      val rotation = imageProxy.imageInfo.rotationDegrees
      val width = imageProxy.width
      val height = imageProxy.height
      // Buffer pixels → camera (sensor) space, exactly like VisionCamera's Frame does.
      val bufferToSensor = Matrix().also { imageProxy.imageInfo.sensorToBufferTransformMatrix.invert(it) }
      detector
        .process(InputImage.fromMediaImage(mediaImage, rotation))
        .addOnSuccessListener { objects ->
          options.onObjects(objects.map { toLiveObject(it, rotation, width, height, bufferToSensor) }.toTypedArray())
        }.addOnFailureListener { error ->
          options.onError(error)
        }.addOnCompleteListener {
          imageProxy.close()
          isBusy.set(false)
        }
    } catch (error: Throwable) {
      imageProxy.close()
      isBusy.set(false)
      options.onError(error)
    }
  }

  private fun toLiveObject(
    detected: DetectedObject,
    rotation: Int,
    width: Int,
    height: Int,
    bufferToSensor: Matrix,
  ): LiveObject {
    val box = detected.boundingBox
    fun corner(
      u: Int,
      v: Int,
    ): CameraSpacePoint {
      val point = uprightToBuffer(u.toFloat(), v.toFloat(), rotation, width, height)
      bufferToSensor.mapPoints(point)
      return CameraSpacePoint(point[0].toDouble(), point[1].toDouble())
    }
    return LiveObject(
      corner(box.left, box.top),
      corner(box.right, box.top),
      corner(box.right, box.bottom),
      corner(box.left, box.bottom),
      detected.trackingId?.toDouble() ?: -1.0,
    )
  }
}
