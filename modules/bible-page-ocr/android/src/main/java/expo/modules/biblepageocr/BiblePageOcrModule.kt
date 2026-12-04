package expo.modules.biblepageocr

import android.graphics.BitmapFactory
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class BiblePageOcrModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("BiblePageOcr")

    AsyncFunction("scanPage") { uri: String, width: Double, height: Double, languages: List<String>, promise: Promise ->
      val path = uri.removePrefix("file://")
      val bitmap = try {
        BitmapFactory.decodeFile(path)
      } catch (error: Exception) {
        null
      }
      if (bitmap == null) {
        promise.reject("decode_failed", "Could not read the photo", null)
        return@AsyncFunction
      }

      val image = InputImage.fromBitmap(bitmap, 0)
      val recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
      val imageWidth = bitmap.width.toDouble().coerceAtLeast(1.0)
      val imageHeight = bitmap.height.toDouble().coerceAtLeast(1.0)

      recognizer.process(image)
        .addOnSuccessListener { text ->
          val lines = mutableListOf<Map<String, Any>>()
          for (block in text.textBlocks) {
            for (line in block.lines) {
              val box = line.boundingBox ?: continue
              lines.add(
                mapOf(
                  "text" to line.text,
                  "box" to mapOf(
                    "x" to (box.left.toDouble() / imageWidth),
                    "y" to (box.top.toDouble() / imageHeight),
                    "width" to (box.width().toDouble() / imageWidth),
                    "height" to (box.height().toDouble() / imageHeight)
                  ),
                  "confidence" to line.confidence
                )
              )
            }
          }
          bitmap.recycle()
          recognizer.close()
          promise.resolve(mapOf("lines" to lines))
        }
        .addOnFailureListener { error ->
          bitmap.recycle()
          recognizer.close()
          promise.reject("ocr_failed", error.message ?: "Text recognition failed", error)
        }
    }
  }
}
