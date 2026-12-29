import Flutter
import ImageIO
import UIKit

/// Decodes images in HDR for Dart and draws them in views of their own, because
/// the surface Flutter draws into on iOS holds next to nothing brighter than SDR
/// white.
///
/// UIKit shows one in its range from iOS 17.
final class HdrImages: NSObject, FlutterPlugin {
  fileprivate var images: [Int: UIImage] = [:]
  private var nextId = 0

  /// The most pixels an image is decoded to, as on Android. A page may have twice
  /// as many, which would take 192 MB, and the reader holds the pages beside it.
  private static let maxPixels: CGFloat = 12_000_000

  // One at a time: a decoded page takes tens of megabytes.
  private let decoding = DispatchQueue(
    label: "dev.publira.app.hdr_images", qos: .userInitiated)

  /// Whether ImageIO decodes what image-server makes of an upload of more than 10
  /// bits a channel, which it is asked once: a 12-bit AVIF is outside the profiles
  /// every decoder of AV1 has to read.
  private lazy var decodesRenditions: Bool = {
    guard #available(iOS 17.0, *),
      let sample = Data(base64Encoded: Self.sample, options: .ignoreUnknownCharacters)
    else { return false }
    return Self.decoded(sample, maxWidth: nil)?.isHighDynamicRange ?? false
  }()

  static func register(with registrar: FlutterPluginRegistrar) {
    let images = HdrImages()
    let channel = FlutterMethodChannel(
      name: "dev.publira.app/hdr_images",
      binaryMessenger: registrar.messenger()
    )
    registrar.addMethodCallDelegate(images, channel: channel)
    registrar.register(HdrImageViewFactory(images), withId: "dev.publira.app/hdr_image")
  }

  func handle(_ call: FlutterMethodCall, result: @escaping FlutterResult) {
    switch call.method {
    case "showsHdr":
      result(showsHdr())
    case "decode":
      guard let arguments = call.arguments as? [String: Any],
        let image = arguments["image"] as? FlutterStandardTypedData
      else {
        result(FlutterError(code: "bad_arguments", message: "decode takes an image", details: nil))
        return
      }
      decode(image.data, maxWidth: arguments["maxWidth"] as? Int, result: result)
    case "release":
      if let id = call.arguments as? Int {
        images[id] = nil
      }
      result(nil)
    default:
      result(FlutterMethodNotImplemented)
    }
  }

  private func showsHdr() -> Bool {
    guard #available(iOS 17.0, *) else { return false }
    let scene = UIApplication.shared.connectedScenes.lazy.compactMap { $0 as? UIWindowScene }.first
    // The headroom the screen has at best, rather than the one it has now, which
    // follows its brightness.
    return (scene?.screen ?? UIScreen.main).potentialEDRHeadroom > 1 && decodesRenditions
  }

  private func decode(_ image: Data, maxWidth: Int?, result: @escaping FlutterResult) {
    guard #available(iOS 17.0, *) else {
      result(FlutterError(code: "unsupported", message: "iOS 17 shows HDR first", details: nil))
      return
    }
    decoding.async {
      let decoded = Self.decoded(image, maxWidth: maxWidth)
      DispatchQueue.main.async {
        guard let decoded else {
          result(
            FlutterError(
              code: "undecodable", message: "ImageIO does not decode the image", details: nil))
          return
        }
        let id = self.nextId
        self.nextId += 1
        self.images[id] = decoded
        // Half-precision samples, which is what ImageIO decodes HDR to.
        let pixels = decoded.size.width * decoded.scale * decoded.size.height * decoded.scale
        result(["id": id, "byteCount": Int(pixels) * 8])
      }
    }
  }

  @available(iOS 17.0, *)
  private static func decoded(_ image: Data, maxWidth: Int?) -> UIImage? {
    var configuration = UIImageReader.Configuration()
    configuration.prefersHighDynamicRange = true
    configuration.preparesImagesForDisplay = true
    if let size = size(of: image) {
      let scale = min(
        CGFloat(maxWidth ?? .max) / size.width, sqrt(maxPixels / (size.width * size.height)))
      if scale < 1 {
        configuration.preferredThumbnailSize = CGSize(
          width: size.width * scale, height: size.height * scale)
      }
    }
    return UIImageReader(configuration: configuration).image(data: image)
  }

  private static func size(of image: Data) -> CGSize? {
    guard let source = CGImageSourceCreateWithData(image as CFData, nil),
      let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
      let width = properties[kCGImagePropertyPixelWidth] as? CGFloat,
      let height = properties[kCGImagePropertyPixelHeight] as? CGFloat
    else { return nil }
    return CGSize(width: width, height: height)
  }

  /// 16 by 16 pixels in PQ with 12 bits a channel, made by image-processor.
  private static let sample = """
      AAAAHGZ0eXBhdmlmAAAAAG1pZjFhdmlmbWlhZgAAAOptZXRhAAAAAAAAACFoZGxyAAAAAAAAAABw
      aWN0AAAAAAAAAAAAAAAAAAAAACJpbG9jAAAAAERAAAEAAQAAAAABDgABAAAAAAAAABoAAAAjaWlu
      ZgAAAAAAAQAAABVpbmZlAgAAAAABAABhdjAxAAAAAA5waXRtAAAAAAABAAAAamlwcnAAAABLaXBj
      bwAAAAxhdjFDgUBsAAAAABNjb2xybmNseAAJABAACYAAAAAUaXNwZQAAAAAAAAAQAAAAEAAAABBw
      aXhpAAAAAAMMDAwAAAAXaXBtYQAAAAAAAAABAAEEgQIDBAAAACJtZGF0EgAKCVgM/9jQkQCeEDIL
      FkAJJJJEAAB4l7Q=
    """
}

private final class HdrImageViewFactory: NSObject, FlutterPlatformViewFactory {
  private let images: HdrImages

  init(_ images: HdrImages) {
    self.images = images
  }

  func createArgsCodec() -> FlutterMessageCodec & NSObjectProtocol {
    FlutterStandardMessageCodec.sharedInstance()
  }

  func create(
    withFrame frame: CGRect, viewIdentifier viewId: Int64, arguments args: Any?
  ) -> FlutterPlatformView {
    let arguments = args as? [String: Any]
    let image = (arguments?["id"] as? Int).flatMap { images.images[$0] }
    return HdrImageView(image, covers: arguments?["fit"] as? String == "cover")
  }
}

/// One image, drawn as `Image` draws it with the `BoxFit` Dart names.
private final class HdrImageView: NSObject, FlutterPlatformView {
  private let imageView: UIImageView

  init(_ image: UIImage?, covers: Bool) {
    imageView = UIImageView(image: image)
    imageView.contentMode = covers ? .scaleAspectFill : .scaleAspectFit
    imageView.clipsToBounds = true
    imageView.isUserInteractionEnabled = false
    if #available(iOS 17.0, *) {
      imageView.preferredImageDynamicRange = .high
    }
  }

  func view() -> UIView { imageView }
}
