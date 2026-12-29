import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/api/connect_exception.dart';
import 'package:publira/app.dart';
import 'package:publira/links/app_link.dart';
import 'package:publira/router.dart';
import 'package:publira/tenant/app_support.dart';

import 'support/fake_auth.dart';
import 'support/fake_catalog_repository.dart';
import 'support/fake_links.dart';
import 'support/fake_offline_library.dart';
import 'support/pump_until.dart';

/// [AppSupportRepository] that answers with [releases], or throws [failure]
/// in its place.
class _FakeAppSupportRepository implements AppSupportRepository {
  _FakeAppSupportRepository({
    this.releases = const ServedReleases(),
    this.listing,
  });

  ServedReleases releases;
  ConnectException? failure;
  Uri? listing;
  var reads = 0;

  @override
  Future<ServedReleases> servedReleases() async {
    reads++;
    if (failure case final failure?) {
      throw failure;
    }
    return releases;
  }

  @override
  Future<Uri?> storeListing() async => listing;
}

final _listing = Uri.https('apps.apple.com', '/app/example-reader/id123');

void main() {
  group('ServedReleases', () {
    const zeroX = ServedReleases(
      installRelease: '0.10.0',
      oldestAppRelease: '0.9.2',
    );
    const oneX = ServedReleases(
      installRelease: '1.3.0',
      oldestAppRelease: '1.0.0',
    );

    for (final (releases, release, served) in [
      (zeroX, '0.10.0', true),
      (zeroX, '0.9.2', true),
      (zeroX, '0.9.1', false),
      (zeroX, '0.10.1', false),
      (zeroX, '0.10.0-rc.1', true),
      (oneX, '1.0.0', true),
      (oneX, '1.0.0-rc.1', false),
      (oneX, '1.4.0', false),
      (oneX, '2.0.0', false),
    ]) {
      test('${served ? 'serves' : 'does not serve'} an app built from '
          '$release on ${releases.installRelease}', () {
        expect(releases.serves(release), served);
      });
    }

    test('rules nothing out with a bound it leaves empty', () {
      expect(
        const ServedReleases(installRelease: '0.10.0').serves('0.1.0'),
        isTrue,
      );
      expect(
        const ServedReleases(oldestAppRelease: '0.9.2').serves('9.0.0'),
        isTrue,
      );
      expect(const ServedReleases().serves('0.1.0'), isTrue);
    });

    test('serves a build that names no release', () {
      expect(zeroX.serves(''), isTrue);
      expect(zeroX.serves('dev'), isTrue);
    });
  });

  group('AppSupport', () {
    test('is served until the install says otherwise', () async {
      final repository = _FakeAppSupportRepository(
        releases: const ServedReleases(
          installRelease: '0.10.0',
          oldestAppRelease: '0.9.2',
        ),
        listing: _listing,
      );
      final support = AppSupport(release: '0.9.1', repository: repository);
      expect(support.served, isTrue);

      await support.check();

      expect(support.served, isFalse);
      expect(support.storeListing, _listing);
    });

    test('an install it cannot reach leaves the app served', () async {
      final repository = _FakeAppSupportRepository(
        releases: const ServedReleases(installRelease: '0.10.0'),
      );
      final support = AppSupport(release: '0.11.0', repository: repository);
      await support.check();
      expect(support.served, isFalse);

      repository.failure = const ConnectException(
        code: 'unavailable',
        message: 'offline',
      );
      await support.check();

      expect(support.served, isTrue);
    });

    test('any other failure leaves the last answer in place', () async {
      final repository = _FakeAppSupportRepository(
        releases: const ServedReleases(installRelease: '0.10.0'),
      );
      final support = AppSupport(release: '0.11.0', repository: repository);
      await support.check();

      repository.failure = const ConnectException(
        code: 'internal',
        message: 'HTTP 404',
      );
      await support.check();

      expect(support.served, isFalse);
    });
  });

  group('the app', () {
    Future<FakeExternalBrowser> pumpApp(
      WidgetTester tester,
      AppSupport support,
    ) async {
      final browser = FakeExternalBrowser();
      await tester.pumpWidget(
        PubliraApp(
          router: createAppRouter(),
          catalog: FakeCatalogRepository(series: fixtureSeries),
          auth: fakeAuthController(),
          offline: InMemoryOfflineLibrary(),
          site: const PublicSite(host: 'reader.example.com'),
          browser: browser,
          appSupport: support,
        ),
      );
      return browser;
    }

    testWidgets('asks the reader to update an app the install does not serve, '
        'and opens its store listing', (tester) async {
      final browser = await pumpApp(
        tester,
        AppSupport(
          release: '0.9.1',
          repository: _FakeAppSupportRepository(
            releases: const ServedReleases(
              installRelease: '0.10.0',
              oldestAppRelease: '0.9.2',
            ),
            listing: _listing,
          ),
        ),
      );

      await pumpUntilFound(tester, find.byKey(const ValueKey('app-update')));
      expect(find.text('Update the app'), findsOneWidget);
      expect(find.byType(AppBar), findsNothing);

      await tester.tap(find.byKey(const ValueKey('app-update-open-store')));
      await pumpUntilTrue(
        tester,
        () => browser.opened.isNotEmpty,
        description: 'the store listing to open',
      );

      expect(browser.opened, [_listing]);
    });

    testWidgets('says it could not open a store listing the device cannot '
        'show', (tester) async {
      final browser = await pumpApp(
        tester,
        AppSupport(
          release: '0.9.1',
          repository: _FakeAppSupportRepository(
            releases: const ServedReleases(oldestAppRelease: '0.9.2'),
            listing: _listing,
          ),
        ),
      );
      browser.succeeds = false;
      await pumpUntilFound(
        tester,
        find.byKey(const ValueKey('app-update-open-store')),
      );

      await tester.tap(find.byKey(const ValueKey('app-update-open-store')));
      await pumpUntilFound(tester, find.text('Could not open the link.'));

      expect(find.text('Could not open the link.'), findsOneWidget);
    });

    testWidgets('offers no store to open where it knows no listing', (
      tester,
    ) async {
      await pumpApp(
        tester,
        AppSupport(
          release: '0.9.1',
          repository: _FakeAppSupportRepository(
            releases: const ServedReleases(oldestAppRelease: '0.9.2'),
          ),
        ),
      );

      await pumpUntilFound(tester, find.byKey(const ValueKey('app-update')));
      expect(find.byKey(const ValueKey('app-update-open-store')), findsNothing);
    });

    for (final (name, releases) in [
      (
        'an install that serves it',
        const ServedReleases(
          installRelease: '0.10.0',
          oldestAppRelease: '0.9.2',
        ),
      ),
      ('an install that names no releases', const ServedReleases()),
    ]) {
      testWidgets('opens as it does today against $name', (tester) async {
        final repository = _FakeAppSupportRepository(releases: releases);
        await pumpApp(
          tester,
          AppSupport(release: '0.9.2', repository: repository),
        );

        await pumpUntilFound(tester, find.byType(AppBar));
        expect(repository.reads, 1);
        expect(find.byKey(const ValueKey('app-update')), findsNothing);
      });
    }

    testWidgets('asks again when the reader returns to the app', (
      tester,
    ) async {
      final repository = _FakeAppSupportRepository(
        releases: const ServedReleases(installRelease: '0.9.2'),
      );
      await pumpApp(
        tester,
        AppSupport(release: '0.9.2', repository: repository),
      );
      await pumpUntilFound(tester, find.byType(AppBar));
      expect(find.byKey(const ValueKey('app-update')), findsNothing);

      // The install was upgraded two releases past the app while it was in
      // the background.
      repository.releases = const ServedReleases(
        installRelease: '0.11.0',
        oldestAppRelease: '0.10.0',
      );
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await pumpUntilFound(tester, find.byKey(const ValueKey('app-update')));

      expect(repository.reads, 2);
      expect(find.byKey(const ValueKey('app-update')), findsOneWidget);
    });
  });
}
