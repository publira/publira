import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:publira/offline/file_offline_library.dart';

/// Removes the temporary directory [libraries] wrote under, if it is still
/// there, once none of them writes any more.
///
/// The app the test pumped saves what it reads without waiting for the save,
/// so a page or an index can still be landing in the directory after the test
/// body has finished, and a recursive delete that lists the directory before
/// such a write fails on a directory that is no longer empty.
Future<void> removeOfflineRoot(
  Directory directory,
  Iterable<FileOfflineLibrary> libraries,
) async {
  await Future.wait([for (final library in libraries) library.close()]);
  if (await directory.exists()) {
    await directory.delete(recursive: true);
  }
}
