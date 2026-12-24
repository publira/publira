import 'package:material_ui/material_ui.dart';
import 'package:publira/catalog/catalog_pager.dart';
import 'package:publira/catalog/catalog_states.dart';
import 'package:publira/layout/window_width.dart';
import 'package:publira/typography/autospaced_text.dart';

/// How many rows before the end of a list the page under them is asked for. A
/// phone shows about eight tiles at once, so a page started five rows early is
/// usually on screen before the reader reaches the row that asked for it.
const readAheadRows = 5;

/// The rows a [pager] has read and the page under them, as the item count and
/// the item builder of a list or a sliver.
///
/// Building a row near the end asks for the next page, so what lays these out
/// has to build its items as they come into view.
class PagedRows<T, F extends Object> {
  const PagedRows({
    required this.pager,
    required this.items,
    this.columns = 1,
    required this.sectionKey,
    required this.failureCopy,
    required this.itemBuilder,
    this.onRetryMore,
    this.showMoreLabel,
  });

  final CatalogPager<T, Object?, F> pager;

  /// What stands on screen of the rows [pager] has read.
  final List<T> items;

  /// How many of [items] stand side by side in one row.
  final int columns;

  /// Names the footer on screen: the spinner is `<sectionKey>-loading`, the
  /// failure `<sectionKey>-error` with its `<sectionKey>-retry`, and the
  /// button of [showMoreLabel] `<sectionKey>`.
  final String sectionKey;

  /// What the footer says went wrong when a later page has failed.
  final String Function(F failure) failureCopy;

  final Widget Function(T item) itemBuilder;

  /// What the footer's retry does once a later page has failed. Asks for that
  /// page again when `null`.
  final VoidCallback? onRetryMore;

  /// The button that asks for the next page, for a list with something under
  /// it: reading ahead would push what is under it away for as long as there
  /// is a page left. `null` reads ahead.
  final String? showMoreLabel;

  int get _rows => rowCount(items.length, columns);

  /// How many items [build] answers for.
  int get count => _rows + (pager.hasFooter ? 1 : 0);

  Widget build(BuildContext context, int index) {
    if (showMoreLabel == null && index >= _rows - readAheadRows) {
      pager.readMore();
    }
    if (index < _rows) {
      return ColumnRow(
        row: index,
        columns: columns,
        itemCount: items.length,
        itemBuilder: (context, index) => itemBuilder(items[index]),
      );
    }
    final failure = pager.moreFailure;
    if (showMoreLabel case final label?
        when failure == null && !pager.isReading) {
      return Padding(
        padding: const EdgeInsets.all(16),
        child: Center(
          child: OutlinedButton(
            key: ValueKey(sectionKey),
            onPressed: pager.retryMore,
            child: AutospacedText(label),
          ),
        ),
      );
    }
    return PageFooter(
      sectionKey: sectionKey,
      message: failure == null ? null : failureCopy(failure),
      onRetry: onRetryMore ?? pager.retryMore,
      failure: failure,
    );
  }
}
