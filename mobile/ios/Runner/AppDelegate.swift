import Flutter
import UIKit

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
    let captures: FlutterPluginRegistrar? = engineBridge.pluginRegistry.registrar(
      forPlugin: "ScreenCaptures")
    if let captures {
      ScreenCaptures.register(with: captures)
    }
    let backupExclusion: FlutterPluginRegistrar? = engineBridge.pluginRegistry.registrar(
      forPlugin: "BackupExclusion")
    if let backupExclusion {
      BackupExclusion.register(with: backupExclusion)
    }
    let sensitiveClipboard: FlutterPluginRegistrar? = engineBridge.pluginRegistry.registrar(
      forPlugin: "SensitiveClipboard")
    if let sensitiveClipboard {
      SensitiveClipboard.register(with: sensitiveClipboard)
    }
    let hdrImages: FlutterPluginRegistrar? = engineBridge.pluginRegistry.registrar(
      forPlugin: "HdrImages")
    if let hdrImages {
      HdrImages.register(with: hdrImages)
    }
    let aesCtr: FlutterPluginRegistrar? = engineBridge.pluginRegistry.registrar(
      forPlugin: "AesCtrChannel")
    if let aesCtr {
      AesCtrChannel.register(with: aesCtr)
    }
  }
}
