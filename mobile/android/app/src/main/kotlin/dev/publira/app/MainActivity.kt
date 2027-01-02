package dev.publira.app

import android.os.Bundle
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine

class MainActivity : FlutterActivity() {
    private val aesCtr = AesCtr()
    private val hdrImages = HdrImages(this)
    private val screenCaptures = ScreenCaptures(this)
    private val sensitiveClipboard = SensitiveClipboard(this)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        current = this
    }

    override fun onDestroy() {
        if (current === this) {
            current = null
        }
        hdrImages.onDestroy()
        super.onDestroy()
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        aesCtr.attach(flutterEngine.dartExecutor.binaryMessenger)
        hdrImages.attach(flutterEngine)
        screenCaptures.attach(flutterEngine.dartExecutor.binaryMessenger)
        sensitiveClipboard.attach(flutterEngine.dartExecutor.binaryMessenger)
    }

    override fun onStart() {
        super.onStart()
        screenCaptures.onStart()
    }

    override fun onStop() {
        screenCaptures.onStop()
        super.onStop()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        sensitiveClipboard.onWindowFocusChanged(hasFocus)
    }

    companion object {
        /** The activity the app is running in, for [MicrosoftSignInRedirectActivity]. */
        var current: MainActivity? = null
            private set
    }
}
