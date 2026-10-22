package com.margelo.nitro.threedvision

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.os.SystemClock
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.segmentation.subject.Subject
import com.google.mlkit.vision.segmentation.subject.SubjectSegmentation
import com.google.mlkit.vision.segmentation.subject.SubjectSegmenterOptions
import java.io.FileOutputStream
import java.util.concurrent.ExecutionException
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException

/**
 * Writes an 8-bit grayscale mask PNG (255 = object) of the photo's main
 * subject, in the photo's STORED pixel orientation (BitmapFactory ignores
 * EXIF, exactly like the C++ decoder), so the mask lines up with the photo.
 */
internal object SubjectSegmentationRunner {
  private val segmenter by lazy {
    SubjectSegmentation.getClient(
      SubjectSegmenterOptions
        .Builder()
        .enableMultipleSubjects(
          SubjectSegmenterOptions.SubjectResultOptions
            .Builder()
            .enableConfidenceMask()
            .build(),
        ).build(),
    )
  }

  fun run(
    photoPath: String,
    maskPath: String,
    maxSide: Int,
    engine: String,
  ): SubjectMaskResult {
    val started = SystemClock.elapsedRealtime()
    fun result(
      found: Boolean = false,
      width: Int = 0,
      height: Int = 0,
      error: String = "",
    ) = SubjectMaskResult(
      engine,
      found,
      width.toDouble(),
      height.toDouble(),
      0.0,
      0.0,
      0.0,
      0.0,
      (SystemClock.elapsedRealtime() - started).toDouble(),
      error,
    )

    val bitmap = decodeStoredOrientation(toFilePath(photoPath), maxSide) ?: return result(error = "unreadable")
    try {
      val segmentation = Tasks.await(segmenter.process(InputImage.fromBitmap(bitmap, 0)), 20, TimeUnit.SECONDS)
      val subjects = segmentation.subjects
      if (subjects.isEmpty()) return result() // ML Kit sees no foreground object
      val best =
        subjects.maxByOrNull { s ->
          subjectScore(
            s.width.toDouble() * s.height,
            (s.startX + s.width / 2.0) / bitmap.width,
            (s.startY + s.height / 2.0) / bitmap.height,
          )
        }!!
      writeMaskPng(best, bitmap.width, bitmap.height, toFilePath(maskPath))
      return result(found = true, width = bitmap.width, height = bitmap.height)
    } catch (e: ExecutionException) {
      val message = e.cause?.message ?: e.message ?: "unknown"
      val downloading = message.contains("download", ignoreCase = true)
      return result(error = if (downloading) "model-downloading" else "mlkit-failed: $message")
    } catch (e: TimeoutException) {
      return result(error = "timeout")
    } finally {
      bitmap.recycle()
    }
  }

  private fun toFilePath(pathOrUri: String): String =
    if (pathOrUri.startsWith("file://")) Uri.parse(pathOrUri).path ?: pathOrUri.removePrefix("file://") else pathOrUri

  /** Downsampled decode (power-of-two sample, then exact scale) without EXIF rotation. */
  private fun decodeStoredOrientation(
    path: String,
    maxSide: Int,
  ): Bitmap? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeFile(path, bounds)
    if (bounds.outWidth <= 0 || bounds.outHeight <= 0) return null
    var sample = 1
    while (maxOf(bounds.outWidth, bounds.outHeight) / (sample * 2) >= maxSide) sample *= 2
    val decoded =
      BitmapFactory.decodeFile(
        path,
        BitmapFactory.Options().apply {
          inSampleSize = sample
          inPreferredConfig = Bitmap.Config.ARGB_8888
        },
      ) ?: return null
    val longSide = maxOf(decoded.width, decoded.height)
    if (longSide <= maxSide) return decoded
    val scale = maxSide.toDouble() / longSide
    val scaled =
      Bitmap.createScaledBitmap(
        decoded,
        maxOf(1, Math.round(decoded.width * scale).toInt()),
        maxOf(1, Math.round(decoded.height * scale).toInt()),
        true,
      )
    if (scaled != decoded) decoded.recycle()
    return scaled
  }

  private fun writeMaskPng(
    subject: Subject,
    width: Int,
    height: Int,
    path: String,
  ) {
    val confidences = subject.confidenceMask ?: throw IllegalStateException("ML Kit returned no confidence mask")
    confidences.rewind()
    val pixels = IntArray(width * height) { 0xFF000000.toInt() } // opaque black = background
    for (y in 0 until subject.height) {
      val py = subject.startY + y
      if (py < 0 || py >= height) {
        for (x in 0 until subject.width) confidences.get()
        continue
      }
      for (x in 0 until subject.width) {
        val value = confidences.get()
        val px = subject.startX + x
        if (px < 0 || px >= width) continue
        val gray = if (value.isFinite()) (value * 255f).toInt().coerceIn(0, 255) else 0
        pixels[py * width + px] = (0xFF shl 24) or (gray shl 16) or (gray shl 8) or gray
      }
    }
    val bitmap = Bitmap.createBitmap(pixels, width, height, Bitmap.Config.ARGB_8888)
    try {
      FileOutputStream(path).use { out ->
        if (!bitmap.compress(Bitmap.CompressFormat.PNG, 100, out)) throw IllegalStateException("PNG encode failed")
      }
    } finally {
      bitmap.recycle()
    }
  }
}
