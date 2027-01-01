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
        // Its own size, which the decoded image may be smaller than.
        let size = Self.size(of: image) ?? .zero
        result([
          "id": id, "byteCount": Int(pixels) * 8,
          "width": Int(size.width), "height": Int(size.height),
        ])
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
    let covers = arguments?["fit"] as? String == "cover"
    if let image, let puzzle = (arguments?["puzzle"] as? [String: Any]).flatMap(HdrPuzzle.init) {
      return HdrPuzzleView(image, puzzle: puzzle, covers: covers)
    }
    return HdrImageView(image, covers: covers)
  }
}

/// One image, drawn as `Image` draws it with the `BoxFit` Dart names.
private final class HdrImageView: NSObject, FlutterPlatformView {
  private let imageView: UIImageView

  init(_ image: UIImage?, covers: Bool) {
    imageView = .highDynamicRange(image)
    imageView.contentMode = covers ? .scaleAspectFill : .scaleAspectFit
    imageView.clipsToBounds = true
    imageView.isUserInteractionEnabled = false
  }

  func view() -> UIView { imageView }
}

extension UIImageView {
  fileprivate static func highDynamicRange(_ image: UIImage?) -> UIImageView {
    let view = UIImageView(image: image)
    if #available(iOS 17.0, *) {
      view.preferredImageDynamicRange = .high
    }
    return view
  }
}

/// How a page is composed of its atlas, as `PictureOverlay` in Dart sends it.
private struct HdrPuzzle {
  /// Where a tile goes in the page, and where its pixels begin in the atlas.
  struct Tile {
    let frame: CGRect
    let origin: CGPoint
  }

  let size: CGSize
  let atlasSize: CGSize
  let tiles: [Tile]

  init?(_ arguments: [String: Any]) {
    guard let width = arguments["width"] as? Int, let height = arguments["height"] as? Int,
      let atlasWidth = arguments["atlasWidth"] as? Int,
      let atlasHeight = arguments["atlasHeight"] as? Int,
      let data = (arguments["tiles"] as? FlutterStandardTypedData)?.data
    else { return nil }
    size = CGSize(width: width, height: height)
    atlasSize = CGSize(width: atlasWidth, height: atlasHeight)
    let numbers: [CGFloat] = data.withUnsafeBytes { bytes in
      stride(from: 0, to: bytes.count, by: 4).map { (at: Int) -> CGFloat in
        CGFloat(bytes.loadUnaligned(fromByteOffset: at, as: Int32.self))
      }
    }
    tiles = stride(from: 0, to: numbers.count, by: 6).map { (at: Int) -> Tile in
      let place = CGPoint(x: numbers[at], y: numbers[at + 1])
      let size = CGSize(width: numbers[at + 2], height: numbers[at + 3])
      let origin = CGPoint(x: numbers[at + 4], y: numbers[at + 5])
      return Tile(frame: CGRect(origin: place, size: size), origin: origin)
    }
  }
}

/// The page an atlas is of, composed of a view for each tile that shows its part
/// of the atlas. No image of the page is made, and the views share the one of the
/// atlas.
private final class HdrPuzzleView: UIView, FlutterPlatformView {
  private let puzzle: HdrPuzzle
  private let covers: Bool

  init(_ atlas: UIImage, puzzle: HdrPuzzle, covers: Bool) {
    self.puzzle = puzzle
    self.covers = covers
    super.init(frame: .zero)
    clipsToBounds = true
    isUserInteractionEnabled = false
    for _ in puzzle.tiles {
      let opening = UIView()
      opening.clipsToBounds = true
      let picture = UIImageView.highDynamicRange(atlas)
      picture.contentMode = .scaleToFill
      opening.addSubview(picture)
      addSubview(opening)
    }
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) {
    fatalError("made in code alone")
  }

  func view() -> UIView { self }

  override func layoutSubviews() {
    super.layoutSubviews()
    let across = bounds.width / puzzle.size.width
    let down = bounds.height / puzzle.size.height
    let scale = covers ? max(across, down) : min(across, down)
    let left = (bounds.width - puzzle.size.width * scale) / 2
    let top = (bounds.height - puzzle.size.height * scale) / 2
    for (tile, opening) in zip(puzzle.tiles, subviews) {
      // By its edges, so that two tiles that meet do so at the same number.
      let (minX, minY) = (left + tile.frame.minX * scale, top + tile.frame.minY * scale)
      let (maxX, maxY) = (left + tile.frame.maxX * scale, top + tile.frame.maxY * scale)
      opening.frame = CGRect(x: minX, y: minY, width: maxX - minX, height: maxY - minY)
      opening.subviews.first?.frame = CGRect(
        x: -tile.origin.x * scale, y: -tile.origin.y * scale,
        width: puzzle.atlasSize.width * scale, height: puzzle.atlasSize.height * scale)
    }
  }
}
