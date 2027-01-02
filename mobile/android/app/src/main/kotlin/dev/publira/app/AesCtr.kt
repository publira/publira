package dev.publira.app

import io.flutter.plugin.common.BinaryMessenger
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import io.flutter.plugin.common.StandardMethodCodec
import java.security.GeneralSecurityException
import javax.crypto.Cipher
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.SecretKeySpec

/** Runs AES in CTR mode for Dart, which has none, on a thread of its own. */
class AesCtr : MethodChannel.MethodCallHandler {
    fun attach(messenger: BinaryMessenger) {
        MethodChannel(
            messenger,
            "dev.publira.app/aes_ctr",
            StandardMethodCodec.INSTANCE,
            messenger.makeBackgroundTaskQueue(),
        ).setMethodCallHandler(this)
    }

    override fun onMethodCall(call: MethodCall, result: MethodChannel.Result) {
        if (call.method != "apply") {
            result.notImplemented()
            return
        }
        try {
            val cipher = Cipher.getInstance("AES/CTR/NoPadding")
            cipher.init(
                Cipher.ENCRYPT_MODE,
                SecretKeySpec(call.argument<ByteArray>("key")!!, "AES"),
                IvParameterSpec(call.argument<ByteArray>("counter")!!),
            )
            result.success(cipher.doFinal(call.argument<ByteArray>("bytes")!!))
        } catch (error: GeneralSecurityException) {
            result.error("failed", error.toString(), null)
        } catch (error: OutOfMemoryError) {
            result.error("failed", error.toString(), null)
        }
    }
}
