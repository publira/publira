import CommonCrypto
import Foundation

/// AES in CTR mode, as CommonCrypto runs it.
enum AesCtr {
  struct Failure: Error {
    let status: CCCryptorStatus
  }

  /// Encrypts `bytes`, or decrypts bytes that are encrypted, which is the same.
  /// The whole of `counter` is incremented as one big-endian number.
  static func apply(_ bytes: Data, key: Data, counter: Data) throws -> Data {
    // CommonCrypto reads a whole block, however long the buffer is.
    guard counter.count == kCCBlockSizeAES128 else {
      throw Failure(status: CCCryptorStatus(kCCParamError))
    }
    var cryptor: CCCryptorRef?
    let created = key.withUnsafeBytes { key in
      counter.withUnsafeBytes { counter in
        CCCryptorCreateWithMode(
          CCOperation(kCCEncrypt), CCMode(kCCModeCTR), CCAlgorithm(kCCAlgorithmAES),
          CCPadding(ccNoPadding), counter.baseAddress, key.baseAddress, key.count, nil, 0, 0,
          CCModeOptions(kCCModeOptionCTR_BE), &cryptor)
      }
    }
    guard created == kCCSuccess, let cryptor else { throw Failure(status: created) }
    defer { CCCryptorRelease(cryptor) }

    var output = Data(count: bytes.count)
    var written = 0
    let updated = output.withUnsafeMutableBytes { output in
      bytes.withUnsafeBytes { bytes in
        CCCryptorUpdate(
          cryptor, bytes.baseAddress, bytes.count, output.baseAddress, output.count, &written)
      }
    }
    guard updated == kCCSuccess, written == bytes.count else { throw Failure(status: updated) }
    return output
  }
}
