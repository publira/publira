import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/auth/provider_sign_in.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/links/app_link.dart';
import 'package:publira/router.dart';

void main() {
  const host = 'shop.example';
  const site = PublicSite(host: host, defaultLocale: 'ja');

  group('appLocationFor', () {
    test('a series URL on the tenant host is the series path', () {
      expect(
        appLocationFor(
          Uri.parse('https://shop.example/series/SERIES01'),
          tenantHost: host,
        ),
        '/series/SERIES01',
      );
    });

    test('an episode URL is the viewer path', () {
      expect(
        appLocationFor(
          Uri.parse('https://shop.example/series/SERIES01/episodes/EPISODE01'),
          tenantHost: host,
        ),
        '/series/SERIES01/episodes/EPISODE01',
      );
    });

    test('a comments URL is the comments path', () {
      expect(
        appLocationFor(
          Uri.parse(
            'https://shop.example/series/SERIES01/episodes/EPISODE01/comments',
          ),
          tenantHost: host,
        ),
        '/series/SERIES01/episodes/EPISODE01/comments',
      );
    });

    test('a locale prefix the catalogs know is stripped', () {
      const cases = {
        'https://shop.example/en/series/SERIES01': '/series/SERIES01',
        'https://shop.example/ja/series/SERIES01': '/series/SERIES01',
        'https://shop.example/ko/series/SERIES01/episodes/EPISODE01':
            '/series/SERIES01/episodes/EPISODE01',
        'https://shop.example/zh-Hans/series/SERIES01': '/series/SERIES01',
        'https://shop.example/zh-Hant/series/SERIES01': '/series/SERIES01',
      };

      for (final entry in cases.entries) {
        expect(
          appLocationFor(Uri.parse(entry.key), tenantHost: host),
          entry.value,
          reason: entry.key,
        );
      }
    });

    test('a checkout return keeps the query the browser sent', () {
      expect(
        appLocationFor(
          Uri.parse(
            'https://shop.example/en/checkout/return?episode=EPISODE01&status=success',
          ),
          tenantHost: host,
        ),
        '/checkout/return?episode=EPISODE01&status=success',
      );
    });

    test('a confirmation link keeps the token the mail carried', () {
      expect(
        appLocationFor(
          Uri.parse('https://shop.example/verify?token=abc123'),
          tenantHost: host,
        ),
        '/verify?token=abc123',
      );
      expect(
        appLocationFor(
          Uri.parse('https://shop.example/ja/verify?token=abc123'),
          tenantHost: host,
        ),
        '/verify?token=abc123',
      );
    });

    test('a password reset link keeps the token the mail carried', () {
      expect(
        appLocationFor(
          Uri.parse('https://shop.example/ko/confirm-password?token=abc123'),
          tenantHost: host,
        ),
        '/confirm-password?token=abc123',
      );
      expect(
        appLocationFor(
          Uri.parse('https://shop.example/reset-password'),
          tenantHost: host,
        ),
        '/reset-password',
      );
    });

    test('an email change link keeps the token the mail carried', () {
      expect(
        appLocationFor(
          Uri.parse('https://shop.example/zh-Hant/confirm-email?token=abc123'),
          tenantHost: host,
        ),
        '/confirm-email?token=abc123',
      );
    });

    test('the announcements open in the app', () {
      expect(
        appLocationFor(
          Uri.parse('https://shop.example/en/announcements'),
          tenantHost: host,
        ),
        '/announcements',
      );
      expect(
        appLocationFor(
          Uri.parse('https://shop.example/announcements/a-1'),
          tenantHost: host,
        ),
        isNull,
      );
    });

    test('http is accepted only where it is allowed', () {
      final uri = Uri.parse('http://shop.example/series/SERIES01');

      expect(
        appLocationFor(uri, tenantHost: host, allowHttp: true),
        '/series/SERIES01',
      );
      expect(appLocationFor(uri, tenantHost: host, allowHttp: false), isNull);
      expect(
        appLocationFor(
          Uri.parse('https://shop.example/verify?token=t'),
          tenantHost: host,
          allowHttp: false,
        ),
        '/verify?token=t',
      );
    });

    test('a path only a notification opens is not opened by a link', () {
      expect(
        appLocationFor(
          Uri.parse('https://shop.example/announcements/a-1'),
          tenantHost: host,
        ),
        isNull,
      );
      expect(openableLocation('/announcements/a-1'), '/announcements/a-1');
    });

    test('a host this build is not pinned to is refused', () {
      expect(
        appLocationFor(
          Uri.parse('https://other.example/series/SERIES01'),
          tenantHost: host,
        ),
        isNull,
      );
    });

    test('a host that only looks like the tenant host is refused', () {
      const cases = [
        'https://shop.example.evil.test/series/SERIES01',
        'https://evil-shop.example/series/SERIES01',
        'https://evilshop.example/series/SERIES01',
        'https://shop.examplex/series/SERIES01',
        'https://xshop.example.test/series/SERIES01',
        'https://shop.example@evil.test/series/SERIES01',
      ];

      for (final uri in cases) {
        expect(
          appLocationFor(Uri.parse(uri), tenantHost: host),
          isNull,
          reason: uri,
        );
      }
    });

    test('the tenant host matches whatever case, userinfo, or port the link '
        'carries', () {
      const cases = [
        'https://SHOP.example/series/SERIES01',
        'https://Shop.Example/series/SERIES01',
        'https://user@shop.example/series/SERIES01',
        'https://user:secret@shop.example/series/SERIES01',
        'https://shop.example:8443/series/SERIES01',
        'https://shop.example:443/series/SERIES01',
      ];

      for (final uri in cases) {
        expect(
          appLocationFor(Uri.parse(uri), tenantHost: host),
          '/series/SERIES01',
          reason: uri,
        );
      }
    });

    test('a tenant host given in upper case matches the same host', () {
      expect(
        appLocationFor(
          Uri.parse('https://shop.example/series/SERIES01'),
          tenantHost: 'SHOP.Example',
        ),
        '/series/SERIES01',
      );
    });

    test('a path the app cannot open is refused', () {
      const cases = [
        'https://shop.example/',
        'https://shop.example/search',
        'https://shop.example/about',
        'https://shop.example/series/',
        'https://shop.example/series/SERIES01/episodes',
        'https://shop.example/series/SERIES01/episodes/',
        'https://shop.example/en/settings',
      ];

      for (final uri in cases) {
        expect(
          appLocationFor(Uri.parse(uri), tenantHost: host),
          isNull,
          reason: uri,
        );
      }
    });

    test('a scheme the site does not use is refused', () {
      expect(
        appLocationFor(
          Uri.parse('publira://shop.example/series/SERIES01'),
          tenantHost: host,
        ),
        isNull,
      );
    });

    test('a tenant host that names a port matches the host on any port', () {
      const cases = [
        'https://localhost/series/SERIES01',
        'https://localhost:3080/series/SERIES01',
        'https://localhost:8443/series/SERIES01',
      ];

      for (final uri in cases) {
        expect(
          appLocationFor(Uri.parse(uri), tenantHost: 'localhost:3080'),
          '/series/SERIES01',
          reason: uri,
        );
      }
    });
  });

  group('openableLocation', () {
    test('a path the app opens from outside is kept with its query', () {
      const cases = [
        '/series/SERIES01',
        '/series/SERIES01/episodes/EPISODE01',
        '/series/SERIES01/episodes/EPISODE01/comments',
        '/announcements',
        '/announcements/a-1',
        '/checkout/return?episode=EPISODE01&status=success',
        '/verify?token=t',
        '/confirm-email?token=t',
      ];

      for (final location in cases) {
        expect(openableLocation(location), location, reason: location);
      }
    });

    test('a screen nothing outside the app opens is refused', () {
      const cases = [
        '/',
        AppRoutes.account,
        AppRoutes.accountDelete,
        AppRoutes.accountEmail,
        AppRoutes.accountPassword,
        AppRoutes.signIn,
        '/agreement/delete',
        '/series/SERIES01/episodes',
        '/announcements/a-1/more',
      ];

      for (final location in cases) {
        expect(openableLocation(location), isNull, reason: location);
      }
    });

    test('a location that is not a path of this app is refused', () {
      const cases = [
        '',
        'series/SERIES01',
        '//evil.example/series/SERIES01',
        r'/\evil.example/series/SERIES01',
        'https://shop.example/series/SERIES01',
      ];

      for (final location in cases) {
        expect(openableLocation(location), isNull, reason: location);
      }
    });
  });

  group('the Android manifest', () {
    test('claims as App Links exactly the openable paths that are App Links, '
        'bare and under every locale prefix, over https alone', () {
      final manifest = File(
        'android/app/src/main/AndroidManifest.xml',
      ).readAsStringSync();
      final filter = RegExp(
        r'<intent-filter android:autoVerify="true">(.*?)</intent-filter>',
        dotAll: true,
      ).firstMatch(manifest)!.group(1)!;
      final claimed = {
        for (final data in RegExp(r'<data\b([^>]*)/>').allMatches(filter))
          _claimOf(data.group(1)!),
      };

      final claims = [
        for (final openable in openablePaths)
          if (openable.appLink) openable.manifestClaim,
      ];
      final prefixes = [
        '',
        for (final locale in AppMessages.supportedLocales)
          '/${locale.toLanguageTag()}',
      ];
      final expected = {
        for (final prefix in prefixes)
          for (final claim in claims)
            'https ${claim.attribute} $prefix${claim.value}',
      };

      expect(claimed, expected);
    });

    test('takes in the address Microsoft returns a sign-in to', () {
      final manifest = File(
        'android/app/src/main/AndroidManifest.xml',
      ).readAsStringSync();

      final redirect = microsoftRedirectUri(
        TargetPlatform.android,
        'com.Example.reader_app',
      );

      expect(
        manifest,
        contains(
          '<data android:scheme="${redirect.scheme}" '
          r'android:host="${microsoftRedirectHost}" '
          'android:path="${redirect.path}"/>',
        ),
      );
      expect(redirect.host, 'com.example.reader_app');
    });
  });

  group('PublicSite.uriFor', () {
    test('the default locale is unprefixed', () {
      expect(
        site.uriFor(AppRoutes.seriesDetailPath('SERIES01'), locale: 'ja'),
        Uri.parse('https://shop.example/series/SERIES01'),
      );
    });

    test('a non-default locale carries its prefix', () {
      expect(
        site.uriFor(AppRoutes.seriesDetailPath('SERIES01'), locale: 'en'),
        Uri.parse('https://shop.example/en/series/SERIES01'),
      );
    });

    test('an unknown default locale is unprefixed', () {
      const unknown = PublicSite(host: host);
      expect(
        unknown.uriFor(AppRoutes.seriesDetailPath('SERIES01'), locale: 'en'),
        Uri.parse('https://shop.example/series/SERIES01'),
      );
    });

    test('an episode path keeps its segments under the prefix', () {
      expect(
        site.uriFor(
          AppRoutes.episodeViewerPath('SERIES01', 'EPISODE01'),
          locale: 'en',
        ),
        Uri.parse('https://shop.example/en/series/SERIES01/episodes/EPISODE01'),
      );
    });
  });

  test('a share of a credited work names the work and its people', () {
    final messages = AppMessages.forLocale(const Locale('en'))!;
    expect(
      shareMessage(
        messages,
        title: 'Seed Series',
        creatorNames: const ['Ada', 'Bea', 'Cyd'],
      ),
      'Seed Series by Ada, Bea, and Cyd',
    );
  });

  test('a share of a work credited to nobody is the title alone', () {
    final messages = AppMessages.forLocale(const Locale('en'))!;
    expect(
      shareMessage(messages, title: 'Seed Series', creatorNames: const []),
      'Seed Series',
    );
  });
}

/// A `<data>` entry of the App Links filter as `<scheme> <attribute> <value>`,
/// with its host required to be the one the build is pinned to.
String _claimOf(String attributes) {
  final values = {
    for (final match in RegExp(
      r'android:(\w+)="([^"]*)"',
    ).allMatches(attributes))
      match.group(1)!: match.group(2)!,
  };
  expect(values['host'], r'${tenantHost}', reason: attributes);
  final path = values.entries.singleWhere(
    (entry) => entry.key != 'scheme' && entry.key != 'host',
  );
  return '${values['scheme']} ${path.key} ${path.value}';
}
