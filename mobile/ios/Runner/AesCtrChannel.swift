import Flutter
import Foundation

/// Runs `AesCtr` for Dart, which has no AES, on a thread of its own.
final class AesCtrChannel: NSObject, FlutterPlugin {
  static func register(with registrar: FlutterPluginRegistrar) {
    let messenger = registrar.messenger()
    let channel = FlutterMethodChannel(
      name: "dev.publira.app/aes_ctr",
      binaryMessenger: messenger,
      codec: FlutterStandardMethodCodec.sharedInstance(),
      taskQueue: messenger.makeBackgroundTaskQueue?()
    )
    registrar.addMethodCallDelegate(AesCtrChannel(), channel: channel)
  }

  func handle(_ call: FlutterMethodCall, result: @escaping FlutterResult) {
    guard call.method == "apply" else {
      result(FlutterMethodNotImplemented)
      return
    }
    guard let arguments = call.arguments as? [String: Any],
      let bytes = arguments["bytes"] as? FlutterStandardTypedData,
      let key = arguments["key"] as? FlutterStandardTypedData,
      let counter = arguments["counter"] as? FlutterStandardTypedData
    else {
      result(
        FlutterError(
          code: "bad_arguments", message: "apply takes bytes, a key, and a counter", details: nil))
      return
    }
    do {
      let output = try AesCtr.apply(bytes.data, key: key.data, counter: counter.data)
      result(FlutterStandardTypedData(bytes: output))
    } catch {
      result(FlutterError(code: "failed", message: "\(error)", details: nil))
    }
  }
}
