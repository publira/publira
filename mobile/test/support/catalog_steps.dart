import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

import 'pump_until.dart';
import 'tap.dart';

/// The catalog's own list, which runs down the screen under the shelves that
/// scroll across it.
Finder catalogList() => find
    .byWidgetPredicate(
      (widget) =>
          widget is Scrollable && widget.axisDirection == AxisDirection.down,
    )
    .first;

/// Taps [viewAll], the "View all" of a catalog shelf, once the shelf has read
/// its cards.
///
/// The shelf shows its action only once it has cards, and by then the sections
/// above it may have grown as they finished loading and pushed it below the
/// fold, so the wait does not ask for the action to be on screen and the tap
/// scrolls the catalog to it.
Future<void> openShelfList(
  WidgetTester tester,
  Key viewAll, {
  Duration timeout = const Duration(seconds: 10),
}) async {
  await pumpUntilRouteSettled(
    tester,
    find.byKey(viewAll, skipOffstage: false),
    timeout: timeout,
  );
  await tapVisible(tester, find.byKey(viewAll), scrollable: catalogList());
}
