import 'package:publira/links/app_link.dart';

/// Where a link a tenant wrote — an announcement's, or one inside a published
/// page — takes the reader.
sealed class TenantLinkDestination {
  const TenantLinkDestination();
}

/// A screen of this app.
class InAppDestination extends TenantLinkDestination {
  const InAppDestination(this.location);

  final String location;
}

/// A path on the tenant site the app has no route for: one of the tenant's
/// published pages, which the app shows itself, or else the site's own page
/// at [url].
class SitePathDestination extends TenantLinkDestination {
  const SitePathDestination({required this.path, required this.url});

  /// The locale-less path, which is also a published page's slug when it
  /// names one.
  final String path;
  final Uri url;
}

/// A page on another site, handed to the browser.
class ExternalDestination extends TenantLinkDestination {
  const ExternalDestination(this.url);

  final Uri url;
}

/// Where [linkUrl] takes a reader of [locale], or `null` when it is not a
/// link the app may follow.
///
/// The tenant writes a path on its site or an absolute `http(s)` URL, the
/// shapes the site accepts. A path, or a URL on [site]'s host, opens in the
/// app when the app has that screen, and is otherwise a [SitePathDestination]
/// on the tenant's own site in [locale]. `//evil.example` and
/// `/\evil.example` read as paths to a person and as another origin to a
/// browser, so both are refused.
TenantLinkDestination? tenantLinkDestination(
  String linkUrl, {
  required PublicSite site,
  required String locale,
}) {
  final trimmed = linkUrl.trim();
  if (trimmed.isEmpty || trimmed.length > 2048) {
    return null;
  }
  if (trimmed.startsWith('/')) {
    if (trimmed.startsWith('//') || trimmed.startsWith(r'/\')) {
      return null;
    }
    final path = Uri.tryParse(trimmed);
    if (path == null) {
      return null;
    }
    // The prefix the tenant may have written is dropped, so the page opens
    // in the reader's language rather than in the one the link was typed in.
    final bare = stripLocalePrefix(path.path);
    final location = appLocationFor(
      Uri.parse(
        'https://${site.host}',
      ).replace(path: bare, query: path.hasQuery ? path.query : null),
      tenantHost: site.host,
    );
    if (location != null) {
      return InAppDestination(location);
    }
    return _sitePathDestination(path, site: site, locale: locale);
  }
  if (!trimmed.startsWith('https://') && !trimmed.startsWith('http://')) {
    return null;
  }
  final url = Uri.tryParse(trimmed);
  if (url == null || url.host.isEmpty) {
    return null;
  }
  // The tenant wrote this link into its own content rather than another app
  // handing it over, so an `http` one to its site still opens in the app.
  final location = appLocationFor(url, tenantHost: site.host, allowHttp: true);
  if (location != null) {
    return InAppDestination(location);
  }
  if (hostMatches(url.host, site.host)) {
    return _sitePathDestination(url, site: site, locale: locale);
  }
  return ExternalDestination(url);
}

/// The page [link] names on [site], rebuilt on the site's own origin in
/// [locale]: a path and a full URL of the same page open the same address,
/// whatever scheme, port, or locale prefix the tenant typed.
SitePathDestination _sitePathDestination(
  Uri link, {
  required PublicSite site,
  required String locale,
}) {
  final path = stripLocalePrefix(link.path);
  return SitePathDestination(
    path: path,
    url: site
        .uriFor(path, locale: locale)
        .replace(
          query: link.hasQuery ? link.query : null,
          fragment: link.hasFragment ? link.fragment : null,
        ),
  );
}
