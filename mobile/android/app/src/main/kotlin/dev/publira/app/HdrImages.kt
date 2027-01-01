package dev.publira.app

import android.app.Activity
import android.content.Context
import android.content.pm.ActivityInfo
import android.graphics.Bitmap
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.View
import android.widget.ImageView
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import io.flutter.plugin.common.StandardMessageCodec
import io.flutter.plugin.platform.PlatformView
import io.flutter.plugin.platform.PlatformViewFactory
import java.util.concurrent.Executors

/**
 * Decodes images in HDR for Dart and draws them in views of their own, because
 * Flutter draws on Android into a surface in sRGB.
 *
 * Only Android 14 and later show one: before it, a window has no way to draw
 * brighter than SDR white next to content in SDR.
 */
class HdrImages(private val activity: Activity) : MethodChannel.MethodCallHandler {
    private val bitmaps = mutableMapOf<Int, Bitmap>()
    private var nextId = 0
    private var visibleViews = 0

    // One at a time: a decoded page takes tens of megabytes.
    private val decoding = Executors.newSingleThreadExecutor()
    private val main = Handler(Looper.getMainLooper())

    fun attach(engine: FlutterEngine) {
        MethodChannel(engine.dartExecutor.binaryMessenger, "dev.publira.app/hdr_images")
            .setMethodCallHandler(this)
        engine.platformViewsController.registry.registerViewFactory(
            "dev.publira.app/hdr_image",
            object : PlatformViewFactory(StandardMessageCodec.INSTANCE) {
                override fun create(context: Context, viewId: Int, args: Any?) =
                    HdrImageView(context, args as Map<*, *>)
            },
        )
    }

    fun onDestroy() {
        decoding.shutdownNow()
        bitmaps.clear()
    }

    override fun onMethodCall(call: MethodCall, result: MethodChannel.Result) {
        when (call.method) {
            "showsHdr" -> result.success(showsHdr())
            "decode" -> decode(call.argument("image")!!, call.argument("maxWidth"), result)
            "release" -> {
                bitmaps.remove(call.arguments as Int)
                result.success(null)
            }
            else -> result.notImplemented()
        }
    }

    private fun showsHdr(): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
            activity.display?.isHdrSdrRatioAvailable == true

    private fun decode(image: ByteArray, maxWidth: Int?, result: MethodChannel.Result) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            result.error("unsupported", "Android ${Build.VERSION.RELEASE} draws no HDR", null)
            return
        }
        decoding.execute {
            val outcome =
                try {
                    Result.success(HdrBitmap.decode(image, maxWidth))
                } catch (error: Exception) {
                    Result.failure(error)
                } catch (error: OutOfMemoryError) {
                    Result.failure(error)
                }
            main.post {
                outcome.fold({ decoded ->
                    val bitmap = decoded.bitmap
                    val id = nextId++
                    bitmaps[id] = bitmap
                    val gains = bitmap.gainmap?.gainmapContents?.allocationByteCount ?: 0
                    result.success(
                        mapOf(
                            "id" to id,
                            "byteCount" to bitmap.allocationByteCount + gains,
                            "width" to decoded.width,
                            "height" to decoded.height,
                        ),
                    )
                }, { result.error("undecodable", it.toString(), null) })
            }
        }
    }

    /**
     * One image, or the page `puzzle` composes of it, drawn as `Image` draws it
     * with the `BoxFit` in `fit`. The window is in HDR for as long as one is in it,
     * which costs power.
     */
    private inner class HdrImageView(context: Context, arguments: Map<*, *>) : PlatformView {
        private val view =
            object : ImageView(context) {
                override fun onAttachedToWindow() {
                    super.onAttachedToWindow()
                    countVisible(1)
                }

                override fun onDetachedFromWindow() {
                    super.onDetachedFromWindow()
                    countVisible(-1)
                }
            }

        init {
            view.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            view.scaleType =
                if (arguments["fit"] == "cover") {
                    ImageView.ScaleType.CENTER_CROP
                } else {
                    ImageView.ScaleType.FIT_CENTER
                }
            val bitmap = bitmaps[arguments["id"] as Int]
            val puzzle = arguments["puzzle"] as Map<*, *>?
            if (bitmap != null && puzzle != null) {
                view.setImageDrawable(PuzzleDrawable(bitmap, puzzle))
            } else {
                view.setImageBitmap(bitmap)
            }
        }

        override fun getView(): View = view

        override fun dispose() = view.setImageDrawable(null)
    }

    private fun countVisible(change: Int) {
        visibleViews += change
        val mode =
            if (visibleViews > 0) {
                ActivityInfo.COLOR_MODE_HDR
            } else {
                ActivityInfo.COLOR_MODE_DEFAULT
            }
        if (activity.window.colorMode != mode) {
            activity.window.colorMode = mode
        }
    }
}
