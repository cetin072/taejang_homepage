package expo.modules.taejangfieldphoto

import android.app.Activity
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.provider.MediaStore
import androidx.core.content.FileProvider
import expo.modules.kotlin.activityresult.AppContextActivityResultContract
import expo.modules.kotlin.activityresult.AppContextActivityResultLauncher
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.util.UUID

class FieldPhotoProvider : FileProvider()

// Only the system camera receives temporary access to the single output URI.
// Never use an arbitrary file or returned intent URI as an upload source.
private object TakePhoto : AppContextActivityResultContract<File, Boolean> {
  override fun createIntent(context: Context, input: File): Intent {
    val uri = FileProvider.getUriForFile(context, context.packageName + ".fieldphoto", input)
    return Intent(MediaStore.ACTION_IMAGE_CAPTURE).apply {
      putExtra(MediaStore.EXTRA_OUTPUT, uri)
      clipData = ClipData.newRawUri("photo", uri)
      addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
  }

  override fun parseResult(input: File, resultCode: Int, intent: Intent?) =
    resultCode == Activity.RESULT_OK && input.length() > 0
}

class TaejangFieldPhotoModule : Module() {
  private lateinit var launcher: AppContextActivityResultLauncher<File, Boolean>

  override fun definition() = ModuleDefinition {
    Name("TaejangFieldPhoto")
    RegisterActivityContracts {
      launcher = registerForActivityResult(TakePhoto) { file, _ -> file.delete() }
    }
    AsyncFunction("capture") Coroutine { ->
      val directory = File(requireNotNull(appContext.reactContext).cacheDir, "FieldPhoto")
      directory.mkdirs()
      // A previous capture may have been interrupted by process death.
      directory.listFiles()?.filter { it.lastModified() < System.currentTimeMillis() - 3600000L }
        ?.forEach { it.delete() }
      val output = File(directory, UUID.randomUUID().toString() + ".jpg")
      var captured = false
      try {
        captured = launcher.launch(output)
        if (captured) output.name else null
      } finally {
        // Successful captures are removed after JS finishes encoding them.
        if (!captured) output.delete()
      }
    }
  }
}
