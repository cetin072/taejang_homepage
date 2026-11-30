package expo.modules.taejangplayupdate

import com.google.android.play.core.appupdate.AppUpdateManagerFactory
import com.google.android.play.core.install.model.UpdateAvailability
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class TaejangPlayUpdateModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("TaejangPlayUpdate")
    AsyncFunction("getAvailableVersionCode") { promise: Promise ->
      val context = appContext.reactContext
      if (context == null || context.packageName != "com.cetin072.taejang.staff") {
        promise.resolve(null)
      } else {
        try {
          AppUpdateManagerFactory.create(context).appUpdateInfo
            .addOnSuccessListener { info ->
              val available = info.updateAvailability() == UpdateAvailability.UPDATE_AVAILABLE
              promise.resolve(if (available) info.availableVersionCode() else null)
            }
            .addOnFailureListener { promise.resolve(null) }
            .addOnCanceledListener { promise.resolve(null) }
        } catch (_: Exception) {
          promise.resolve(null)
        }
      }
    }
  }
}
