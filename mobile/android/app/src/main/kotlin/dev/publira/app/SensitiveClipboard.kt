package dev.publira.app

import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.os.Build
import android.os.PersistableBundle
import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel

/**
 * Puts the values Dart names on the clipboard marked sensitive, and takes one
 * back off while it is still the clip this put there.
 *
 * The mark masks the clip in the copy confirmation of Android 13 and later and
 * keeps it out of keyboards' clipboard histories; earlier versions read the
 * same extra by its literal key. Android gives a clip no expiry, so Dart asks
 * for the clear. Android answers nothing about the clipboard to an app
 * without window focus, so a clear asked for then waits until the focus
 * returns.
 */
class SensitiveClipboard(private val context: Context) : MethodChannel.MethodCallHandler {
    // Looked up on first use: an activity has no system services while it
    // is being constructed.
    private val clipboard by lazy { context.getSystemService(ClipboardManager::class.java) }

    /** The clip this put there, until it is taken off or found replaced. */
    private var held: Held? = null
    private var clearPending = false

    fun attach(messenger: BinaryMessenger) {
        MethodChannel(messenger, "dev.publira.app/sensitive_clipboard").setMethodCallHandler(this)
    }

    override fun onMethodCall(call: MethodCall, result: MethodChannel.Result) {
        when (call.method) {
            "copy" -> {
                val text = call.argument<String>("text")
                if (text == null) {
                    result.error("bad_arguments", "copy takes a text", null)
                    return
                }
                copy(text)
                result.success(null)
            }
            "clear" -> {
                clearPending = true
                clearIfHeld()
                result.success(null)
            }
            else -> result.notImplemented()
        }
    }

    fun onWindowFocusChanged(hasFocus: Boolean) {
        if (hasFocus && clearPending) {
            clearIfHeld()
        }
    }

    private fun copy(text: String) {
        val clip = ClipData.newPlainText("", text)
        clip.description.extras = PersistableBundle().apply {
            putBoolean(EXTRA_IS_SENSITIVE, true)
        }
        clipboard.setPrimaryClip(clip)
        clearPending = false
        held = Held(text, timestampOf(clipboard.primaryClipDescription))
    }

    private fun clearIfHeld() {
        val held = held
        if (held == null) {
            clearPending = false
            return
        }
        // Without window focus, or with nothing on the clipboard, there is no
        // description: either way the clear waits for the next focus.
        val description = clipboard.primaryClipDescription ?: return
        val timestamp = timestampOf(description)
        // The time a clip was set tells this one apart without reading what
        // another app may have put there since, which Android 12 and later
        // tell the reader about.
        val ours = if (held.timestamp != null && timestamp != null) {
            held.timestamp == timestamp
        } else {
            clipboard.primaryClip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.text?.toString() == held.text
        }
        if (ours) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                clipboard.clearPrimaryClip()
            } else {
                clipboard.setPrimaryClip(ClipData.newPlainText("", ""))
            }
        }
        this.held = null
        clearPending = false
    }

    private fun timestampOf(description: ClipDescription?): Long? =
        if (description != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            description.timestamp
        } else {
            null
        }

    private class Held(val text: String, val timestamp: Long?)

    private companion object {
        /** `ClipDescription.EXTRA_IS_SENSITIVE`, which only API 33 declares. */
        const val EXTRA_IS_SENSITIVE = "android.content.extra.IS_SENSITIVE"
    }
}
