/// @docImport 'package:material_ui/material_ui.dart';
library;

import 'package:flutter/scheduler.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

/// Pumps until [finder] matches, instead of [WidgetTester.pumpAndSettle].
///
/// A [CircularProgressIndicator] never goes idle, so `pumpAndSettle` hangs
/// while a catalog request is in flight.
Future<void> pumpUntilFound(
  WidgetTester tester,
  Finder finder, {
  Duration timeout = const Duration(seconds: 10),
}) async {
  final clock = tester.binding.clock;
  final end = clock.now().add(timeout);
  while (clock.now().isBefore(end)) {
    await tester.pump(const Duration(milliseconds: 50));
    if (finder.evaluate().isNotEmpty) {
      return;
    }
  }
  fail('Timed out waiting for $finder');
}

/// Pumps until [condition] holds, for state no widget reveals — an image
/// request the fixture server has recorded, say, which lands after the widget
/// that triggered it is already on screen.
///
/// [timeout] is measured on the binding's clock, which a widget test only
/// moves by pumping, so a loaded machine makes the wait slower rather than
/// making it fail.
Future<void> pumpUntilTrue(
  WidgetTester tester,
  bool Function() condition, {
  String description = 'condition',
  Duration timeout = const Duration(seconds: 10),
}) async {
  final clock = tester.binding.clock;
  final end = clock.now().add(timeout);
  while (clock.now().isBefore(end)) {
    await tester.pump(const Duration(milliseconds: 50));
    if (condition()) {
      return;
    }
  }
  fail('Timed out waiting for $description');
}

/// Pumps until [finder] matches nothing, for a widget on its way out: a dialog
/// closing, or a placeholder whose read has not answered yet.
///
/// [finder] matching nothing yet passes too, so the widget has to have been
/// drawn before this is called.
Future<void> pumpUntilGone(
  WidgetTester tester,
  Finder finder, {
  Duration timeout = const Duration(seconds: 10),
}) => pumpUntilTrue(
  tester,
  () => finder.evaluate().isEmpty,
  // Not `$finder`, which reads the widgets of its last match, and those can
  // have left the tree already.
  description: 'no ${finder.describeMatch(Plurality.many)}',
  timeout: timeout,
);

/// Pumps until [finder] matches and the route holding it has stopped moving,
/// for a step that is about to tap or type on that screen.
///
/// [pumpUntilFound] returns on the first frame the widget exists, while the
/// route carrying it may still be animating in, and a tap sent during a
/// transition is dropped. A route's own animations are the wait that cannot
/// return mid-transition.
///
/// Those animations have to be read together with [ModalRoute.offstage]. On
/// the first frame of a push the [HeroController] builds the incoming route
/// offstage so hero geometry can be measured, and an offstage route reports a
/// complete primary animation and a dismissed secondary one whatever its
/// transition is really doing. Every widget already has its final size and
/// position on that frame, so a tap derives the offset it will have once the
/// route arrives and lands on the route underneath, which is still the one
/// being hit tested.
///
/// The route [finder] matches has to be the one on top, which is what a test
/// about to interact with it wants: a widget on a route another one covers
/// keeps a completed secondary animation and never settles.
///
/// A widget that leaves the tree while this waits keeps it waiting, since
/// `every` holds for an empty match and would hand the caller nothing to tap.
Future<void> pumpUntilRouteSettled(
  WidgetTester tester,
  Finder finder, {
  Duration timeout = const Duration(seconds: 10),
}) async {
  await pumpUntilFound(tester, finder, timeout: timeout);
  await pumpUntilTrue(
    tester,
    () {
      final elements = tester.elementList(finder);
      return elements.isNotEmpty && elements.every(_isRouteSettled);
    },
    description: 'the route holding $finder to finish transitioning',
    timeout: timeout,
  );
}

/// Whether the route [element] sits on is on stage and takes part in no
/// transition any more, including one a reader is still dragging with a back
/// gesture.
bool _isRouteSettled(Element element) {
  final route = ModalRoute.of(element);
  if (route == null) {
    return true;
  }
  if (route.offstage || (route.navigator?.userGestureInProgress ?? false)) {
    return false;
  }
  return (route.animation?.isCompleted ?? true) &&
      (route.secondaryAnimation?.isDismissed ?? true);
}

/// Pumps until no transient frame callback is left registered.
///
/// `PageView` reports its new page halfway through the turn animation, and
/// `ScrollAwareImageProvider` keeps rescheduling the incoming page's image
/// resolution on a frame callback for as long as the scroll is fast. A test
/// that ends as soon as the page number changes therefore leaves that callback
/// behind, and the binding reports it as an animation that outlived the widget
/// tree once the test tears the tree down.
Future<void> pumpUntilNoPendingFrameCallbacks(
  WidgetTester tester, {
  Duration timeout = const Duration(seconds: 10),
}) async {
  await pumpUntilTrue(
    tester,
    () => SchedulerBinding.instance.transientCallbackCount == 0,
    description: 'the pending frame callbacks to drain',
    timeout: timeout,
  );
}

/// [pumpUntilTrue] for state only an asynchronous read can see, such as what
/// the offline library has written to the device.
Future<void> pumpUntilTrueAsync(
  WidgetTester tester,
  Future<bool> Function() condition, {
  String description = 'condition',
  Duration timeout = const Duration(seconds: 10),
}) async {
  final clock = tester.binding.clock;
  final end = clock.now().add(timeout);
  while (clock.now().isBefore(end)) {
    await tester.pump(const Duration(milliseconds: 50));
    if (await condition()) {
      return;
    }
  }
  fail('Timed out waiting for $description');
}
