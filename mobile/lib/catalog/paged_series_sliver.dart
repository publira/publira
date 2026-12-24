import 'package:material_ui/material_ui.dart';
import 'package:publira/catalog/catalog_failure.dart';
import 'package:publira/catalog/catalog_pager.dart';
import 'package:publira/catalog/catalog_states.dart';
import 'package:publira/catalog/paged_rows.dart';
import 'package:publira/catalog/series_tile.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/layout/window_width.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/typography/autospaced_text.dart';

/// The series a [pager] has read, as rows of a scroll view, with the page
/// under them at the bottom. A tablet's window lays them out in columns.
///
/// The screen above it owns the first page's loading and failure, which are
/// the whole screen; this is what stands once that page has arrived.
class PagedSeriesSliver extends StatelessWidget {
  const PagedSeriesSliver({
    super.key,
    required this.pager,
    required this.sectionKey,
    required this.emptyMessage,
  });

  final CatalogPager<SeriesItem, Object?, CatalogFailure> pager;

  /// Names the list on screen: `<sectionKey>-empty`, and the footer as
  /// `<sectionKey>-more`.
  final String sectionKey;

  /// What stands in place of the rows when there are none.
  final String emptyMessage;

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    final series = pager.items ?? const <SeriesItem>[];
    if (series.isEmpty && !pager.hasFooter) {
      return SliverToBoxAdapter(
        child: Padding(
          key: ValueKey('$sectionKey-empty'),
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
          child: AutospacedText(emptyMessage),
        ),
      );
    }
    final rows = PagedRows(
      pager: pager,
      items: series,
      columns: columnCount(context),
      sectionKey: '$sectionKey-more',
      failureCopy: (failure) => catalogFailureCopy(
        messages,
        failure,
        messages.commonMoreSeriesFailed,
      ),
      itemBuilder: (series) => SeriesTile(series: series),
    );
    return SliverList.separated(
      itemCount: rows.count,
      separatorBuilder: (context, index) => const Divider(height: 1),
      itemBuilder: rows.build,
    );
  }
}
