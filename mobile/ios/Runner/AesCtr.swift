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
    // CommonCrypto increments the low 64 bits alone and drops what they carry, so
    // the blocks from where they start over are a run of their own.
    let low = number(counter.suffix(8))
    let lastBlock = UInt64(max(bytes.count - 1, 0) / kCCBlockSizeAES128)
    guard lastBlock > UInt64.max - low else {
      return try run(bytes, key: key, counter: counter)
    }
    let carried = (Int(UInt64.max - low) + 1) * kCCBlockSizeAES128
    let high = number(counter.prefix(8)) &+ 1
    let next = withUnsafeBytes(of: high.bigEndian) { Data($0) } + Data(count: 8)
    return try run(bytes.prefix(carried), key: key, counter: counter)
      + run(bytes.dropFirst(carried), key: key, counter: next)
  }

  private static func number(_ bytes: Data) -> UInt64 {
    bytes.reduce(0) { $0 << 8 | UInt64($1) }
  }

  private static func run(_ bytes: Data, key: Data, counter: Data) throws -> Data {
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
