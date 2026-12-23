package dev.threed.app

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager

/**
 * Opens `intent://…#Intent;…;end` URIs (e.g. Scene Viewer). RN's Linking.openURL only does
 * ACTION_VIEW on the raw URI, which nothing resolves for the `intent` scheme.
 *
 * Intent URIs can come from a web page in the Gallery's WebView, so they are treated as
 * untrusted: only AR viewers may be opened, never our own or other apps' components,
 * for an address on Google's AR site; the browser fallback must be there too.
 */
class IntentLauncherModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  override fun getName() = "IntentLauncher"

  private companion object {
    /** Scene Viewer ships in the Google app; ARCore hosts it on some devices. */
    val ALLOWED_PACKAGES = setOf("com.google.android.googlequicksearchbox", "com.google.ar.core")

    fun isArAddress(uri: Uri?) = uri != null && uri.scheme == "https" && uri.host == "arvr.google.com"
  }

  @ReactMethod
  fun openIntentUri(uri: String, promise: Promise) {
    try {
      val intent = Intent.parseUri(uri, Intent.URI_INTENT_SCHEME).apply {
        // Never let a web-supplied URI target our own non-exported components.
        component = null
        selector = null
        addCategory(Intent.CATEGORY_BROWSABLE)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        // No URI permission grants smuggled in through the flags.
        removeFlags(
          Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
            Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION or Intent.FLAG_GRANT_PREFIX_URI_PERMISSION,
        )
      }
      if (intent.`package` !in ALLOWED_PACKAGES) {
        promise.reject("E_OPEN_INTENT", "Only AR viewers can be opened (got package ${intent.`package`})")
        return
      }
      if (intent.action != Intent.ACTION_VIEW || !isArAddress(intent.data)) {
        promise.reject("E_OPEN_INTENT", "Only Scene Viewer addresses can be opened")
        return
      }
      try {
        reactApplicationContext.startActivity(intent)
      } catch (e: ActivityNotFoundException) {
        val fallback = intent.getStringExtra("browser_fallback_url")?.let(Uri::parse)
        if (!isArAddress(fallback)) throw e
        reactApplicationContext.startActivity(
          Intent(Intent.ACTION_VIEW, fallback).addCategory(Intent.CATEGORY_BROWSABLE).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
        )
      }
      promise.resolve(null)
    } catch (e: Exception) {
      promise.reject("E_OPEN_INTENT", "Could not open intent URI: ${e.message}", e)
    }
  }
}

class IntentLauncherPackage : ReactPackage {
  override fun createNativeModules(context: ReactApplicationContext): List<NativeModule> =
    listOf(IntentLauncherModule(context))

  override fun createViewManagers(context: ReactApplicationContext): List<ViewManager<*, *>> = emptyList()
}
