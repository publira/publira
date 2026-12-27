import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/app.dart';
import 'package:publira/router.dart';
import 'package:publira/tenant/tenant_brand_controller.dart';
import 'package:publira/typography/autospaced_text.dart';

import 'support/fake_auth.dart';
import 'support/fake_catalog_repository.dart';
import 'support/fake_offline_library.dart';
import 'support/fake_tenant_brand.dart';

void main() {
  late GoRouter router;
  late FakeCatalogRepository catalog;

  setUp(() {
    router = createAppRouter();
    catalog = FakeCatalogRepository(
      series: fixtureSeries,
      details: fixtureDetails(),
    );
  });

  Future<void> pumpApp(WidgetTester tester) async {
    await tester.pumpWidget(
      PubliraApp(
        router: router,
        catalog: catalog,
        auth: fakeAuthController(),
        offline: InMemoryOfflineLibrary(),
        tenantBrand: TenantBrandController(
          tenantHost: 'localhost',
          repository: FakeTenantBrandRepository(),
        ),
      ),
    );
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 50));
  }

  testWidgets('a catalog tile names the creators of its series with their '
      'roles', (tester) async {
    await pumpApp(tester);

    expect(
      find.byKey(ValueKey('series-tile-credits-${fixtureSeries.first.id}')),
      findsOneWidget,
    );
    expect(
      find.text(
        'Story Seed Author 001 / Art Seed Author 002 and Seed Author 003',
      ),
      findsOneWidget,
    );
  });

  testWidgets('a catalog tile shows the status and the first genre', (
    tester,
  ) async {
    await pumpApp(tester);

    expect(
      tester
          .widget<AutospacedText>(
            find.byKey(
              ValueKey('series-tile-classification-${fixtureSeries.first.id}'),
            ),
          )
          .textSpan!
          .toPlainText(),
      'Ongoing · Fantasy',
    );
  });

  testWidgets('a catalog tile of a series with no classification shows no '
      'classification line', (tester) async {
    catalog.series = [fixtureSeries.last];
    await pumpApp(tester);

    expect(
      find.byKey(
        ValueKey('series-tile-classification-${fixtureSeries.last.id}'),
      ),
      findsNothing,
    );
  });

  testWidgets('a catalog tile of a series credited to nobody shows no '
      'credit line', (tester) async {
    catalog.series = [fixtureSeries.last];
    await pumpApp(tester);

    final tile = find.byKey(ValueKey('series-tile-${fixtureSeries.last.id}'));
    expect(
      find.descendant(of: tile, matching: find.byType(Text)),
      findsNWidgets(2),
    );
    expect(find.text(fixtureSeries.last.description), findsOneWidget);
  });
}
