package com.margelo.nitro.threedvision

import android.content.Context
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import kotlin.math.asin
import kotlin.math.atan2

/**
 * Which way the back camera points, from the fused rotation sensor.
 *
 * GAME_ROTATION_VECTOR (gyro + accelerometer, no compass) is steady indoors and
 * near metal; its yaw zero is arbitrary, which is fine because only differences
 * between photos matter. ROTATION_VECTOR (with compass) is the fallback.
 */
class CameraMotion(context: Context) : SensorEventListener {
  private val manager = context.getSystemService(Context.SENSOR_SERVICE) as SensorManager?
  private val sensor: Sensor? =
    manager?.getDefaultSensor(Sensor.TYPE_GAME_ROTATION_VECTOR) ?: manager?.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR)
  private val rotation = FloatArray(9)
  private var running = false
  private var session = 0

  @Volatile var pose: CameraPose? = null
    private set

  val available: Boolean get() = sensor != null

  @Synchronized
  fun start() {
    if (running || sensor == null) return
    session++
    pose = null
    running = manager!!.registerListener(this, sensor, SensorManager.SENSOR_DELAY_GAME)
  }

  @Synchronized
  fun stop() {
    if (!running) return
    manager?.unregisterListener(this)
    running = false
    pose = null
  }

  override fun onSensorChanged(event: SensorEvent) {
    SensorManager.getRotationMatrixFromVector(rotation, event.values)
    // rotation maps device → world (x east-ish, y north-ish, z up). The back camera looks along device −z.
    val x = -rotation[2]
    val y = -rotation[5]
    val z = (-rotation[8]).coerceIn(-1f, 1f)
    val heading = (Math.toDegrees(atan2(x, y).toDouble()) + 360.0) % 360.0
    val pitch = Math.toDegrees(asin(z).toDouble())
    pose = CameraPose(heading, pitch, session.toDouble())
  }

  override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) = Unit
}
