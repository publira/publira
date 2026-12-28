import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:publira/layout/window_width.dart';

void main() {
  /// What [read] answers in a window [width] wide.
  Future<T> readAt<T>(
    WidgetTester tester,
    double width,
    T Function(BuildContext context) read,
  ) async {
    late T value;
    await tester.pumpWidget(
      MediaQuery(
        data: MediaQueryData(size: Size(width, 800)),
        child: Builder(
          builder: (context) {
            value = read(context);
            return const SizedBox.shrink();
          },
        ),
      ),
    );
    return value;
  }

  group('isTabletWindow', () {
    for (final (width, expected) in [(599.0, false), (600.0, true)]) {
      testWidgets('is $expected at $width wide', (tester) async {
        expect(await readAt(tester, width, isTabletWindow), expected);
      });
    }
  });

  group('columnCount', () {
    for (final (width, expected) in [
      (599.0, 1),
      // 600 holds one column of 480, and a tablet still gets a second.
      (600.0, 2),
      (1439.0, 2),
      (1440.0, 3),
    ]) {
      testWidgets('is $expected at $width wide', (tester) async {
        expect(await readAt(tester, width, columnCount), expected);
      });
    }

    for (final (width, expected) in [
      (599.0, 3),
      // 600 holds three columns of 200, no more than the phone's own count.
      (600.0, 4),
      (999.0, 4),
      (1000.0, 5),
    ]) {
      testWidgets(
        'is $expected at $width wide for a list a phone shows three to a row',
        (tester) async {
          expect(
            await readAt(
              tester,
              width,
              (context) => columnCount(context, phone: 3, minColumnWidth: 200),
            ),
            expected,
          );
        },
      );
    }
  });

  group('rowCount', () {
    for (final (items, columns, expected) in [
      (0, 3, 0),
      (1, 3, 1),
      (3, 3, 1),
      (4, 3, 2),
      (5, 3, 2),
      (6, 3, 2),
      (5, 1, 5),
    ]) {
      test('is $expected for $items items $columns to a row', () {
        expect(rowCount(items, columns), expected);
      });
    }
  });
}
