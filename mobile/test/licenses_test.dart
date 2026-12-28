import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/app.dart';
import 'package:publira/auth/auth_session.dart';
import 'package:publira/router.dart';

import 'support/fake_auth.dart';
import 'support/fake_catalog_repository.dart';
import 'support/pump_until.dart';
import 'support/tap.dart';

/// The licenses `flutter` collected into the app, by the names each is listed
/// under.
///
/// Read from the bundle here because the test binding, unlike the app's,
/// leaves them out of [LicenseRegistry].
Future<List<LicenseEntry>> _bundledLicenses() async {
  final notices = await rootBundle.load('NOTICES.Z');
  final text = utf8.decode(gzip.decode(Uint8List.sublistView(notices)));
  return [
    for (final license in text.split('\n${'-' * 80}\n'))
      if (license.indexOf('\n\n') case final split when split >= 0)
        LicenseEntryWithLineBreaks(
          license.substring(0, split).split('\n'),
          license.substring(split + 2),
        ),
  ];
}

void main() {
  late GoRouter router;
  late List<LicenseEntry> licenses;

  final licensesRow = find.byKey(const ValueKey('account-licenses'));

  setUp(() async {
    TestWidgetsFlutterBinding.ensureInitialized();
    licenses = await _bundledLicenses();
    LicenseRegistry.reset();
    LicenseRegistry.addLicense(() => Stream.fromIterable(licenses));
    addTearDown(LicenseRegistry.reset);
  });

  Future<void> pumpAccount(WidgetTester tester, {AuthSession? session}) async {
    router = createAppRouter(initialLocation: AppRoutes.account);
    await tester.pumpWidget(
      PubliraApp(
        router: router,
        catalog: FakeCatalogRepository(),
        auth: fakeAuthController(session: session),
      ),
    );
    await pumpUntilFound(tester, find.byType(ListTile));
  }

  test('the build collects the license of the repository as Publira\'s', () {
    final text = File('../LICENSE').readAsStringSync();
    expect(licenses.where((license) => license.packages.contains('publira')), [
      isA<LicenseEntryWithLineBreaks>().having(
        (license) => license.text,
        'text',
        text,
      ),
    ]);
  });

  test('the build collects the licenses of the native libraries', () {
    final packages = licenses.expand((license) => license.packages);
    expect(packages, containsAll(['libavif', 'dav1d', 'libyuv']));
  });

  for (final (reader, session) in [
    ('a guest', null),
    ('a signed-in reader', fakeSession),
  ]) {
    testWidgets('$reader reads the license of Publira beside the packages\'', (
      tester,
    ) async {
      await pumpAccount(tester, session: session);

      await tapVisible(
        tester,
        licensesRow,
        scrollable: find.byType(Scrollable).first,
      );
      final page = find.byType(LicensePage);
      Finder row(String package) =>
          find.descendant(of: page, matching: find.text(package));
      final list = find
          .descendant(of: page, matching: find.byType(Scrollable))
          .first;
      await pumpUntilRouteSettled(
        tester,
        find.descendant(of: page, matching: find.byType(ListTile)),
      );
      expect(router.state.uri.path, AppRoutes.accountLicenses);

      // The list is in alphabetical order.
      await tester.scrollUntilVisible(row('go_router'), 400, scrollable: list);
      final publira = row('publira');
      await tester.scrollUntilVisible(publira, 400, scrollable: list);
      await tapVisible(tester, publira);
      await pumpUntilRouteSettled(
        tester,
        find.textContaining('Apache License Version 2.0'),
      );

      // Back goes from the license to the list, and from the list to the
      // account, although the page keeps a navigator of its own.
      await tester.binding.handlePopRoute();
      await pumpUntilRouteSettled(tester, publira);
      await tester.binding.handlePopRoute();
      await pumpUntilRouteSettled(tester, licensesRow);
      expect(router.state.uri.path, AppRoutes.account);
    });
  }
}
