import 'package:flutter/foundation.dart';
import 'package:publira/l10n/formatting.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/l10n/locale_negotiation.dart';

/// The tenant site a share names and an incoming link is accepted from.
///
/// A build is pinned to one host. The public origin is always `https`, which
/// is the address Universal Links and App Links claim; a share of a local
/// stack still hands that form over rather than an http loopback nobody else
/// can open.
@immutable
class PublicSite {
  const PublicSite({required this.host, this.defaultLocale});

  /// Host of `GetTenantByDomain`, without a scheme.
  final String host;

  /// The tenant's default locale code, or `null` until the lookup has
  /// answered. An unknown default is treated as the unprefixed path, which
  /// is always a valid public URL.
  final String? defaultLocale;

  /// Canonical address of an in-app [path] as a reader of [locale] would see
  /// it on the site: the tenant's default locale has no prefix, and every
  /// other catalog does.
  Uri uriFor(String path, {required String locale}) {
    final prefixed = withLocalePrefix(
      path,
      locale: locale,
      defaultLocale: defaultLocale,
    );
    return Uri.parse('https://$host$prefixed');
  }

  @override
  bool operator ==(Object other) {
    return other is PublicSite &&
        other.host == host &&
        other.defaultLocale == defaultLocale;
  }

  @override
  int get hashCode => Object.hash(host, defaultLocale);
}

/// A path the app opens when something outside it names the path, written
/// as its segments with `:name` standing for any one non-empty segment.
///
/// [appLink] says whether the tenant site claims the path as an App Link and
/// a Universal Link, which is what lets a link on the site open it. A path
/// that is not claimed reaches the app only from a push notification.
@immutable
class OpenablePath {
  const OpenablePath(this.pattern, {this.appLink = true});

  final String pattern;
  final bool appLink;

  /// Whether [path], a pathname without a locale prefix, has this shape.
  bool matches(String path) {
    final expected = _segments(pattern);
    final actual = _segments(path);
    if (expected.length != actual.length) {
      return false;
    }
    for (var index = 0; index < expected.length; index++) {
      if (!expected[index].startsWith(':') &&
          expected[index] != actual[index]) {
        return false;
      }
    }
    return true;
  }

  /// The `<data>` attribute the Android manifest claims this path by, and its
  /// value: `path` for a fixed path, and for one with a parameter
  /// `pathPrefix` up to the first parameter, which the platform matches
  /// across segments as the apple-app-site-association's `*` does.
  ({String attribute, String value}) get manifestClaim {
    final segments = _segments(pattern);
    final fixed = segments.takeWhile((segment) => !segment.startsWith(':'));
    if (fixed.length == segments.length) {
      return (attribute: 'path', value: pattern);
    }
    return (attribute: 'pathPrefix', value: '${_join(fixed.toList())}/');
  }
}

/// Every path the app opens when something outside it names the path: a link
/// to the tenant site, the route the app is launched on, and the route of a
/// push notification.
///
/// The App Links these claim are declared again by the Android manifest's
/// `<data>` entries and by `web-storefront`'s apple-app-site-association,
/// bare and under each locale prefix. `test/app_link_test.dart` holds the
/// manifest to this list, and `web-storefront`'s
/// `mobile-app-association.test.ts` holds the association to the manifest.
const openablePaths = [
  OpenablePath('/series/:seriesId'),
  OpenablePath('/series/:seriesId/episodes/:episodeId'),
  OpenablePath('/series/:seriesId/episodes/:episodeId/comments'),
  OpenablePath('/checkout/return'),
  // The account mails' links: a confirmation, a password reset request, the
  // reset link itself, and either link of an email change. A token rides
  // along in the query, which is kept.
  OpenablePath('/verify'),
  OpenablePath('/reset-password'),
  OpenablePath('/confirm-password'),
  OpenablePath('/confirm-email'),
  OpenablePath('/announcements'),
  // The announcement a notification of a new one opens.
  OpenablePath('/announcements/:announcementId', appLink: false),
];

/// In-app location for a tenant-site [uri], or `null` when it is not one
/// this app opens.
///
/// The host must be [tenantHost], which is `PUBLIRA_TENANT_HOST`. A locale
/// prefix the catalogs know is stripped, so `/en/series/SR01` and
/// `/series/SR01` are the same series, and the remainder must be a path of
/// [openablePaths] that the site claims as an App Link.
/// Query strings ride along, which is how a checkout return still names the
/// episode it was started for and a confirmation or reset link still carries
/// its token.
///
/// The site is served over `https`, which is the only scheme its App Links
/// claim, so a release build takes no other. [allowHttp] also takes `http`,
/// which a development stack serves on, and which a link the tenant wrote
/// into its own content may still carry.
String? appLocationFor(
  Uri uri, {
  required String tenantHost,
  bool allowHttp = !kReleaseMode,
}) {
  if (uri.scheme != 'https' && !(allowHttp && uri.scheme == 'http')) {
    return null;
  }
  if (!hostMatches(uri.host, tenantHost)) {
    return null;
  }
  return _openableLocation(
    stripLocalePrefix(uri.path),
    uri,
    appLinksOnly: true,
  );
}

/// [location] when it is an in-app path of [openablePaths], and `null`
/// otherwise: a path that is not this app's, one naming a scheme or a host,
/// or one of a screen nothing outside the app has a reason to open.
///
/// This is how the route a push notification names and the route the app is
/// launched on are read, because both are handed over from outside the app.
String? openableLocation(String location) {
  if (!location.startsWith('/') ||
      location.startsWith('//') ||
      location.startsWith(r'/\')) {
    return null;
  }
  final uri = Uri.tryParse(location);
  if (uri == null || uri.hasScheme || uri.hasAuthority) {
    return null;
  }
  return _openableLocation(_normalizePath(uri.path), uri, appLinksOnly: false);
}

String? _openableLocation(String path, Uri uri, {required bool appLinksOnly}) {
  final openable = openablePaths.any(
    (openable) => (openable.appLink || !appLinksOnly) && openable.matches(path),
  );
  if (!openable) {
    return null;
  }
  if (!uri.hasQuery) {
    return path;
  }
  return Uri(path: path, query: uri.query).toString();
}

/// Public pathname for an in-app [path] in [locale].
///
/// Matches the site: the tenant's default locale is unprefixed, and a
/// catalog the tenant does not default to carries its code in front.
String withLocalePrefix(
  String path, {
  required String locale,
  String? defaultLocale,
}) {
  final normalized = _normalizePath(path);
  final code = locale.trim();
  if (code.isEmpty) {
    return normalized;
  }
  if (defaultLocale == null ||
      code.toLowerCase() == defaultLocale.trim().toLowerCase()) {
    return normalized;
  }
  return normalized == '/' ? '/$code' : '/$code$normalized';
}

/// [pathname] with a leading locale segment the catalogs know removed.
String stripLocalePrefix(String pathname) {
  final segments = _segments(pathname);
  if (segments.isEmpty) {
    return '/';
  }
  if (supportedLocaleForCode(segments.first) == null) {
    return _join(segments);
  }
  return _join(segments.sublist(1));
}

/// Whether [incomingHost] is the hostname of [tenantHost], compared whole
/// and without regard to case: a prefix or suffix match would take
/// `shop.example.evil.test` or `evil-shop.example` for the tenant.
///
/// Neither side's port is looked at, so a link naming any port of the
/// tenant host is accepted. The platform verifies the hostname alone (the
/// `android:host` of the App Links filters, the `applinks:` associated
/// domain), and the link only picks an in-app path whose content comes
/// from the pinned tenant whatever port it named.
bool hostMatches(String incomingHost, String tenantHost) {
  final configured = tenantHost.trim().toLowerCase();
  if (configured.isEmpty) {
    return false;
  }
  final configuredHost = configured.split(':').first;
  return incomingHost.toLowerCase() == configuredHost;
}

String _normalizePath(String path) {
  if (path.isEmpty) {
    return '/';
  }
  return _join(_segments(path));
}

List<String> _segments(String path) => [
  for (final segment in path.split('/'))
    if (segment.isNotEmpty) segment,
];

String _join(List<String> segments) =>
    segments.isEmpty ? '/' : '/${segments.join('/')}';

/// Copy a share carries: the work, and who is credited on it.
///
/// A work nobody is credited on is its own name, rather than a name
/// followed by an empty list. The names are joined the way the reader's
/// language joins a list, so the catalog sentence is the wording around
/// them and nothing else.
String shareMessage(
  AppMessages messages, {
  required String title,
  required List<String> creatorNames,
}) {
  if (creatorNames.isEmpty) {
    return title;
  }
  return messages.shareText(
    title: title,
    creators: messages.formatList(creatorNames),
  );
}
