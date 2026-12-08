import 'package:material_ui/material_ui.dart';
import 'package:publira/catalog/age_rated_visibility.dart';
import 'package:publira/catalog/catalog_pager.dart';
import 'package:publira/catalog/catalog_states.dart';
import 'package:publira/catalog/paged_series_sliver.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/layout/window_width.dart';
import 'package:publira/models/series_item.dart';

/// A cursor-paged list that is the whole of what stands under an app bar:
/// every row [pager] has read, and the page under them asked for as the reader
/// nears the end.
///
/// It owns every state of the list, the first page's loading and failure
/// included, so a screen gives it the pager and the words for its states.
///
/// Every row is a way into part of the catalog that stands on its own, so a
/// tablet's window lays them out in columns.
class PagedList<T> extends StatelessWidget {
  const PagedList({
    super.key,
    required this.pager,
    required this.sectionKey,
    required this.emptyMessage,
    required this.failedMessage,
    required this.itemBuilder,
    this.onRetryMore,
    this.ageRatingOf,
    this.noticesAgeRatedHidden = false,
  });

  final CatalogPager<T, Object?> pager;

  /// Names the list on screen: `<sectionKey>-loading`, `-error`, `-retry`,
  /// `-empty`, and `-results`, and the footer as `<sectionKey>-more`.
  final String sectionKey;

  final String emptyMessage;

  /// What the list calls a failure of its own.
  final String failedMessage;

  final Widget Function(T item) itemBuilder;

  /// What the footer's retry does once a later page has failed. Asks for that
  /// page again when `null`.
  final VoidCallback? onRetryMore;

  /// The rating of the series a row shows, for a list that leaves out what
  /// this install has not confirmed, as [showsAgeRated] decides. `null` keeps
  /// every row.
  final SeriesAgeRating? Function(T item)? ageRatingOf;

  /// Whether the list says so above its rows when [ageRatingOf] left one out,
  /// and in place of [emptyMessage] when it left out every one: search does,
  /// where a missing row would otherwise read as one that did not match.
  final bool noticesAgeRatedHidden;

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    return ListenableBuilder(
      listenable: pager,
      builder: (context, child) {
        final failure = pager.failure;
        if (failure != null) {
          return CatalogMessage(
            key: ValueKey('$sectionKey-error'),
            message: catalogFailureCopy(messages, failure, failedMessage),
            actionKey: ValueKey('$sectionKey-retry'),
            actionLabel: messages.commonRetry,
            onAction: pager.restart,
            failure: failure,
          );
        }
        final read = pager.items;
        if (read == null) {
          return Padding(
            key: ValueKey('$sectionKey-loading'),
            padding: const EdgeInsets.all(24),
            child: const Center(child: CircularProgressIndicator()),
          );
        }
        final ageRatingOf = this.ageRatingOf;
        final items = ageRatingOf == null
            ? read
            : ageRatedVisible(context, read, ageRatingOf);
        final notice = noticesAgeRatedHidden && items.length < read.length;
        final hasFooter = pager.hasFooter;
        if (items.isEmpty && !hasFooter) {
          return CatalogMessage(
            key: ValueKey(
              notice ? '$sectionKey-age-rated-hidden' : '$sectionKey-empty',
            ),
            message: notice ? messages.searchAgeRatedHidden : emptyMessage,
          );
        }
        final columns = columnCount(context);
        final rows = rowCount(items.length, columns);
        final lead = notice ? 1 : 0;
        return ListView.separated(
          key: ValueKey('$sectionKey-results'),
          padding: const EdgeInsets.symmetric(vertical: 8),
          itemCount: lead + rows + (hasFooter ? 1 : 0),
          separatorBuilder: (context, index) => const Divider(height: 1),
          itemBuilder: (context, position) {
            if (position < lead) {
              return AgeRatedHiddenNotice(sectionKey: sectionKey);
            }
            final index = position - lead;
            if (index >= rows - readAheadRows) {
              pager.readMore();
            }
            if (index == rows) {
              return PageFooter(
                sectionKey: '$sectionKey-more',
                message: pager.moreFailure == null
                    ? null
                    : catalogFailureCopy(
                        messages,
                        pager.moreFailure,
                        failedMessage,
                      ),
                onRetry: onRetryMore ?? pager.retryMore,
                failure: pager.moreFailure,
              );
            }
            return ColumnRow(
              row: index,
              columns: columns,
              itemCount: items.length,
              itemBuilder: (context, index) => itemBuilder(items[index]),
            );
          },
        );
      },
    );
  }
}
