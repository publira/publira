import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:publira/auth/auth_scope.dart';
import 'package:publira/catalog/age_rated_visibility.dart';
import 'package:publira/catalog/catalog_pager.dart';
import 'package:publira/catalog/catalog_states.dart';
import 'package:publira/catalog/paged_rows.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/layout/window_width.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/navigation/app_tabs.dart';
import 'package:publira/router.dart';

/// A cursor-paged list that is the whole of what stands under an app bar:
/// every row [pager] has read, and the page under them asked for as the reader
/// nears the end.
///
/// It owns every state of the list, the first page's loading and failure
/// included, so a screen gives it the pager and the words for its states.
class PagedList<T, F extends Object> extends StatelessWidget {
  const PagedList({
    super.key,
    required this.pager,
    required this.sectionKey,
    this.listKey,
    required this.emptyMessage,
    required this.failureCopy,
    required this.itemBuilder,
    this.header,
    this.readable = false,
    this.signInPrompt,
    this.onRefresh,
    this.onRetryMore,
    this.ageRatingOf,
    this.noticesAgeRatedHidden = false,
  });

  final CatalogPager<T, Object?, F> pager;

  /// Names the list on screen: `<sectionKey>-loading`, `-error`, `-retry`,
  /// `-empty`, `-signed-out`, `-sign-in`, and `-results`, and the footer as
  /// `<sectionKey>-more`.
  final String sectionKey;

  /// Names the rows on screen in place of `<sectionKey>-results`.
  final ValueKey<String>? listKey;

  final String emptyMessage;

  /// What the list says about a failed read, of the first page or a later one.
  final String Function(F failure) failureCopy;

  final Widget Function(T item) itemBuilder;

  /// What scrolls with the rows above the first of them.
  final Widget? header;

  /// Whether the rows are sentences to read rather than ways into the catalog,
  /// which a tablet's window keeps in one column no wider than
  /// [readableWidth]. Laid out in columns otherwise.
  final bool readable;

  /// What a guest is told in place of a list the API answers for a session
  /// alone, over the way to sign in. `null` for a list anyone may read.
  final String? signInPrompt;

  /// Reads the list again from the top, for a pull and for the retry of a
  /// first page that failed. `null` leaves the pull out, and the retry to
  /// [CatalogPager.restart].
  final Future<void> Function()? onRefresh;

  /// What the footer's retry does once a later page has failed. Asks for that
  /// page again when `null`.
  final VoidCallback? onRetryMore;

  /// The rating of the series a row shows, for a list that leaves out what
  /// this install has not confirmed, as [showsAgeRated] decides. `null` keeps
  /// every row.
  final SeriesAgeRating? Function(T item)? ageRatingOf;

  /// Whether the list says so above its rows when [ageRatingOf] left one out,
  /// and in place of them when it left out every one: search does, where a
  /// missing row would otherwise read as one that did not match.
  final bool noticesAgeRatedHidden;

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    final signInPrompt = this.signInPrompt;
    if (signInPrompt != null && !AuthScope.of(context).isSignedIn) {
      return CatalogMessage(
        key: ValueKey('$sectionKey-signed-out'),
        message: signInPrompt,
        actionKey: ValueKey('$sectionKey-sign-in'),
        actionLabel: messages.commonSignIn,
        onAction: () => context.pushInTab(AppRoutes.signIn),
      );
    }
    return ListenableBuilder(
      listenable: pager,
      builder: (context, child) {
        final onRefresh = this.onRefresh;
        final failure = pager.failure;
        if (failure != null) {
          return CatalogMessage(
            key: ValueKey('$sectionKey-error'),
            message: failureCopy(failure),
            actionKey: ValueKey('$sectionKey-retry'),
            actionLabel: messages.commonRetry,
            onAction: onRefresh == null
                ? pager.restart
                : () => unawaited(onRefresh()),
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
        final list = _list(context, messages, read);
        return onRefresh == null
            ? list
            : RefreshIndicator(onRefresh: onRefresh, child: list);
      },
    );
  }

  Widget _list(BuildContext context, AppMessages messages, List<T> read) {
    // A list too short to scroll still has to be draggable, or the pull that
    // reads it again would not start.
    final physics = onRefresh == null
        ? null
        : const AlwaysScrollableScrollPhysics();
    final ageRatingOf = this.ageRatingOf;
    final items = ageRatingOf == null
        ? read
        : ageRatedVisible(context, read, ageRatingOf);
    final notice = noticesAgeRatedHidden && items.length < read.length;
    // A list whose every row was left out is not an empty one, so the empty
    // message waits for one that holds nothing.
    if (!pager.hasFooter && (read.isEmpty || (notice && items.isEmpty))) {
      final message = CatalogMessage(
        key: ValueKey(
          notice ? '$sectionKey-age-rated-hidden' : '$sectionKey-empty',
        ),
        message: notice ? messages.searchAgeRatedHidden : emptyMessage,
      );
      return onRefresh == null
          ? message
          : ListView(physics: physics, children: [message]);
    }
    final rows = PagedRows(
      pager: pager,
      items: items,
      columns: readable ? 1 : columnCount(context),
      sectionKey: '$sectionKey-more',
      failureCopy: failureCopy,
      itemBuilder: itemBuilder,
      onRetryMore: onRetryMore,
    );
    final header = this.header;
    final leads = [
      ?header,
      if (notice) AgeRatedHiddenNotice(sectionKey: sectionKey),
    ];
    Widget build(BuildContext context, EdgeInsets padding) =>
        ListView.separated(
          key: listKey ?? ValueKey('$sectionKey-results'),
          physics: physics,
          padding: padding,
          itemCount: leads.length + rows.count,
          separatorBuilder: (context, index) => header != null && index == 0
              ? const SizedBox.shrink()
              : const Divider(height: 1),
          itemBuilder: (context, index) => index < leads.length
              ? leads[index]
              : rows.build(context, index - leads.length),
        );
    const padding = EdgeInsets.symmetric(vertical: 8);
    return readable
        ? ReadableScrollPadding(padding: padding, builder: build)
        : build(context, padding);
  }
}
