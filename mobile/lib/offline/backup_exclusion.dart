import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

/// Keeps a directory, and everything under it, out of the device's backups.
typedef BackupExcluder = Future<void> Function(Directory directory);

const _channel = MethodChannel('dev.publira.app/backup_exclusion');

/// [BackupExcluder] through the app's own `ios/` sources, which mark
/// [directory] excluded from iCloud and computer backups.
///
/// Elsewhere there is nothing to mark: the Android manifest keeps the whole
/// app out of backups and device transfers, and the Linux and web builds have
/// no backup to stay out of.
///
/// Throws when iOS refuses the mark, so that a caller who would rather not
/// write than write into a backup can tell.
Future<void> excludeFromBackup(
  Directory directory, {
  MethodChannel channel = _channel,
}) async {
  if (kIsWeb || defaultTargetPlatform != TargetPlatform.iOS) {
    return;
  }
  await channel.invokeMethod<void>('exclude', directory.path);
}
