package com.margelo.nitro.threedvision

/**
 * ML Kit reports boxes in the UPRIGHT image (the buffer rotated clockwise by
 * `rotationDegrees`). VisionCamera's camera space is defined on the raw
 * buffer, so map back first. Same maths as `uprightToBuffer()` in
 * packages/native-vision/src/geometry.ts, which is unit-tested in Jest.
 */
internal fun uprightToBuffer(
  u: Float,
  v: Float,
  rotationDegrees: Int,
  bufferWidth: Int,
  bufferHeight: Int,
): FloatArray =
  when (((rotationDegrees % 360) + 360) % 360) {
    90 -> floatArrayOf(v, bufferHeight - u)
    180 -> floatArrayOf(bufferWidth - u, bufferHeight - v)
    270 -> floatArrayOf(bufferWidth - v, u)
    else -> floatArrayOf(u, v)
  }

/** Same "big and central wins" score as the C++ selectSubject() and the iOS picker. */
internal fun subjectScore(
  area: Double,
  centerX: Double,
  centerY: Double,
): Double {
  val distance = Math.hypot(centerX - 0.5, centerY - 0.5) / Math.hypot(0.5, 0.5)
  return area * maxOf(0.05, 1.0 - 0.6 * distance)
}
