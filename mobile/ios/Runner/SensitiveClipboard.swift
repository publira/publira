import Flutter
import UIKit
import UniformTypeIdentifiers

/// Puts the values Dart names on the pasteboard for this device only and
/// for a limited time, and takes one back off while it is still what this
/// put there.
final class SensitiveClipboard: NSObject, FlutterPlugin {
  /// The pasteboard's change count right after the last copy, until it is
  /// taken off.
  private var changeCount: Int?

  static func register(with registrar: FlutterPluginRegistrar) {
    let channel = FlutterMethodChannel(
      name: "dev.publira.app/sensitive_clipboard",
      binaryMessenger: registrar.messenger()
    )
    registrar.addMethodCallDelegate(SensitiveClipboard(), channel: channel)
  }

  func handle(_ call: FlutterMethodCall, result: @escaping FlutterResult) {
    let pasteboard = UIPasteboard.general
    switch call.method {
    case "copy":
      guard let arguments = call.arguments as? [String: Any],
        let text = arguments["text"] as? String,
        let lifetime = arguments["lifetimeMillis"] as? Int
      else {
        result(
          FlutterError(
            code: "bad_arguments", message: "copy takes a text and a lifetime", details: nil))
        return
      }
      pasteboard.setItems(
        [[UTType.utf8PlainText.identifier: text]],
        options: [
          .localOnly: true,
          .expirationDate: Date(timeIntervalSinceNow: Double(lifetime) / 1000),
        ]
      )
      changeCount = pasteboard.changeCount
      result(nil)
    case "clear":
      // The change count tells this copy apart without reading the
      // pasteboard, which would show the reader the paste banner.
      if let changeCount, pasteboard.changeCount == changeCount {
        pasteboard.items = []
      }
      changeCount = nil
      result(nil)
    default:
      result(FlutterMethodNotImplemented)
    }
  }
}
