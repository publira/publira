import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_test/flutter_test.dart';

/// The platform credential store held in memory, which can refuse a read or a
/// delete as the platform does.
///
/// `FlutterSecureStorage.setMockInitialValues` never refuses either.
class FakeCredentialStorage extends Fake implements FlutterSecureStorage {
  FakeCredentialStorage({
    Map<String, String> entries = const {},
    this.readError,
    this.deleteError,
  }) : entries = {...entries};

  final Map<String, String> entries;

  /// Thrown by every read, and cleared by a write: an entry the platform
  /// cannot decrypt is readable again once it is replaced.
  Exception? readError;

  final Exception? deleteError;
  var deletes = 0;

  @override
  Future<String?> read({
    required String key,
    AppleOptions? iOptions,
    AndroidOptions? aOptions,
    LinuxOptions? lOptions,
    WebOptions? webOptions,
    AppleOptions? mOptions,
    WindowsOptions? wOptions,
  }) async {
    final error = readError;
    if (error != null) {
      throw error;
    }
    return entries[key];
  }

  @override
  Future<void> write({
    required String key,
    required String? value,
    AppleOptions? iOptions,
    AndroidOptions? aOptions,
    LinuxOptions? lOptions,
    WebOptions? webOptions,
    AppleOptions? mOptions,
    WindowsOptions? wOptions,
  }) async {
    readError = null;
    entries[key] = value!;
  }

  @override
  Future<void> delete({
    required String key,
    AppleOptions? iOptions,
    AndroidOptions? aOptions,
    LinuxOptions? lOptions,
    WebOptions? webOptions,
    AppleOptions? mOptions,
    WindowsOptions? wOptions,
  }) async {
    deletes++;
    final error = deleteError;
    if (error != null) {
      throw error;
    }
    entries.remove(key);
  }
}
