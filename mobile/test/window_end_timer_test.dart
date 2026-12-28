import 'package:clock/clock.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:publira/catalog/window_end_timer.dart';

void main() {
  final start = DateTime.utc(2026, 1, 1);

  /// Arms a timer for an end [ahead] of [start], on a clock that moves only
  /// when the test moves it, and records which of its callbacks ran.
  ({List<String> calls, void Function(Duration) advance}) arm(Duration ahead) {
    var now = start;
    final calls = <String>[];
    withClock(
      Clock(() => now),
      () => windowEndTimer(
        end: start.add(ahead),
        onEnd: () => calls.add('end'),
        onStep: () => calls.add('step'),
      ),
    );
    return (calls: calls, advance: (elapsed) => now = now.add(elapsed));
  }

  testWidgets('an end within a step fires at the end', (tester) async {
    final timer = arm(const Duration(hours: 3));

    await tester.pump(const Duration(hours: 3));

    expect(timer.calls, ['end']);
  });

  testWidgets('an end further off fires a step at the step', (tester) async {
    final timer = arm(const Duration(days: 60));

    timer.advance(windowEndTimerStep);
    await tester.pump(windowEndTimerStep);

    expect(timer.calls, ['step']);
  });

  testWidgets('a step held past the end fires the end', (tester) async {
    final timer = arm(const Duration(days: 2));

    // The device slept through the step and woke three days later.
    timer.advance(const Duration(days: 3));
    await tester.pump(windowEndTimerStep);

    expect(timer.calls, ['end']);
  });
}
