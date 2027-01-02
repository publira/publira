import Foundation

/// Holds `AesCtr` in `ios/Runner/` to known answers. Xcode only builds the app in
/// CI, and CommonCrypto is the same on the Mac that builds it, so
/// ios-build-test.sh compiles the two files for that Mac and runs them.
@main
enum AesCtrCheck {
  static func main() throws {
    let key = data("603deb1015ca71be2b73aef0857d77811f352c073b6108d72d9810a30914dff4")
    // The first two blocks of F.5.5 in NIST SP 800-38A.
    try expect(
      AesCtr.apply(
        data("6bc1bee22e409f96e93d7e117393172aae2d8a571e03ac9c9eb76fac45af8e51"),
        key: key, counter: data("f0f1f2f3f4f5f6f7f8f9fafbfcfdfeff")),
      "601ec313775789a5b7a7f504bbf3d228f443e3ca4d62b59aca84e990cacaf5c5")
    // A counter that carries out of its low half after two blocks, and one that
    // carries through the whole block, over a body that ends within one:
    // `openssl enc -aes-256-ctr` over 40 zero bytes.
    try expect(
      AesCtr.apply(
        Data(count: 40), key: key, counter: data("0000000000000000fffffffffffffffe")),
      "917a0ec37162f7d8d7ad20aee7b1dd04289e23e13ec8c34291f27c4ccf3eaa29579be1a0d8922388")
    try expect(
      AesCtr.apply(
        Data(count: 40), key: key, counter: data("ffffffffffffffffffffffffffffffff")),
      "3b3c2921c85a24de9ac606ce6d1d60cce568f68194cf76d6174d4cc04310a85491151e5d0b7a1f1b")
    guard (try? AesCtr.apply(Data(count: 1), key: key, counter: Data(count: 3))) == nil else {
      fail("a counter of 3 bytes was taken")
    }
    print("AesCtr gives the known answers")
  }

  private static func expect(_ actual: Data, _ expected: String) {
    let hex = actual.map { String(format: "%02x", $0) }.joined()
    if hex != expected {
      fail("AesCtr gave \(hex), not \(expected)")
    }
  }

  private static func fail(_ message: String) -> Never {
    FileHandle.standardError.write(Data("error: \(message)\n".utf8))
    exit(1)
  }

  private static func data(_ hex: String) -> Data {
    let digits = Array(hex)
    return Data(
      stride(from: 0, to: digits.count, by: 2).map { UInt8(String(digits[$0...$0 + 1]), radix: 16)! })
  }
}
