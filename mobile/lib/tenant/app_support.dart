import 'package:flutter/foundation.dart';
import 'package:pub_semver/pub_semver.dart';
import 'package:publira/api/connect_exception.dart';

/// The releases an install says it serves an app built from, as
/// `TenantService.GetTenantAppSupport` answers them.
class ServedReleases {
  const ServedReleases({this.installRelease = '', this.oldestAppRelease = ''});

  /// The release the install runs, empty where it did not say.
  final String installRelease;

  /// The oldest release an app can be built from and still be served, empty
  /// where the install did not say.
  final String oldestAppRelease;

  /// Whether an app built from [release] is served.
  ///
  /// A bound the install left empty, or that is not a version, rules nothing
  /// out, and neither does a [release] that is not one, which is what a
  /// development build carries: only a bound the install names can say the
  /// app has fallen out of range.
  bool serves(String release) {
    final app = _version(release);
    if (app == null) {
      return true;
    }
    final newest = _version(installRelease);
    if (newest != null && app > newest) {
      return false;
    }
    final oldest = _version(oldestAppRelease);
    return oldest == null || app >= oldest;
  }

  static Version? _version(String value) {
    final trimmed = value.trim();
    if (trimmed.isEmpty) {
      return null;
    }
    try {
      return Version.parse(trimmed);
    } on FormatException {
      return null;
    }
  }
}

/// Reads what the install serves, and where the app is updated from.
abstract class AppSupportRepository {
  /// Throws [ConnectException] when the install does not answer, which an
  /// install older than the call does as well.
  Future<ServedReleases> servedReleases();

  /// The listing of the app in the store this device installs it from, or
  /// `null` where there is none to open.
  Future<Uri?> storeListing();
}

/// Whether the install serves the release the app was built from, which every
/// screen gives way to one asking the reader to update while it does not.
///
/// The answer is held for the run only. A launch without a network, which
/// cannot ask, reads what the device saved as it always does, so the episodes
/// a reader downloaded stay readable offline whatever the install would say.
class AppSupport extends ChangeNotifier {
  AppSupport({required this.release, required this._repository});

  /// The release the app was built from, empty for a build that names none.
  final String release;

  final AppSupportRepository _repository;

  bool _served = true;
  Uri? _storeListing;
  bool _checking = false;

  /// Whether the install's last answer serves [release]. It does until the
  /// install says otherwise.
  bool get served => _served;

  /// Where the reader updates the app, read once the install has said it does
  /// not serve it, or `null` where there is none.
  Uri? get storeListing => _storeListing;

  /// Asks the install which releases it serves.
  ///
  /// An install that cannot be reached leaves the app served: the reader may
  /// be offline, and the saved episodes are what the app then reads. Any other
  /// failure, such as an install older than the call, leaves the last answer
  /// in place.
  Future<void> check() async {
    if (_checking) {
      return;
    }
    _checking = true;
    try {
      final ServedReleases releases;
      try {
        releases = await _repository.servedReleases();
      } on ConnectException catch (error) {
        if (error.isUnavailable) {
          _set(served: true, storeListing: null);
        }
        return;
      }
      if (releases.serves(release)) {
        _set(served: true, storeListing: null);
        return;
      }
      Uri? listing;
      try {
        listing = await _repository.storeListing();
      } on ConnectException {
        listing = null;
      }
      _set(served: false, storeListing: listing);
    } finally {
      _checking = false;
    }
  }

  void _set({required bool served, required Uri? storeListing}) {
    if (served == _served && storeListing == _storeListing) {
      return;
    }
    _served = served;
    _storeListing = storeListing;
    notifyListeners();
  }
}
