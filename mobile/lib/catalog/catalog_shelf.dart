import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:publira/catalog/age_rated_visibility.dart';
import 'package:publira/catalog/catalog_failure.dart';
import 'package:publira/catalog/catalog_repository.dart';
import 'package:publira/catalog/catalog_states.dart';
import 'package:publira/catalog/eye_catch.dart';
import 'package:publira/catalog/eye_catch_cover.dart';
import 'package:publira/l10n/formatting.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/typography/autospaced_text.dart';

/// The two lines under a card's cover, which is what they are allowed to grow
/// to before the text starts to ellipsize.
const _shelfCardTextHeight = 80.0;

/// The cover plus the two lines under it. Every shelf reserves it, loading or
/// loaded, so a row arriving does not move the ones below it.
const _shelfHeight =
    SeriesShelfCard.width / SeriesShelfCard.coverAspectRatio +
    _shelfCardTextHeight;

/// The heading a shelf stands under and the way out beside it.
typedef ShelfFrame = ({String heading, Widget? action});

/// The heading a shelf stands under when a read fails, and what it says about
/// that failure.
typedef ShelfFailureFrame = ({String heading, String failureMessage});

/// A failed read of one of the two lists a shelf can show, naming which one,
/// so the shelf can report the failure under that list's own words rather
/// than the ones it was given for the other.
class ShelfReadFailure implements Exception {
  const ShelfReadFailure(this.list, this.failure);

  /// Which list could not be read, as the screen holding the shelf names it.
  final Object list;

  final CatalogFailure failure;

  @override
  String toString() => 'ShelfReadFailure($list, $failure)';
}

/// One horizontal shelf: a heading, and a row of cards under it.
///
/// An empty answer takes the heading with it. A shelf is a way into part of
/// the catalog, and a tenant with no chart or nothing in the middle of reading
/// is not a tenant with an empty chart.
///
/// The shelf reads its page by itself, and again whenever the repository in
/// [CatalogScope] or the app's locale changes, so a screen that holds one only
/// says what to read.
class CatalogShelf<T> extends StatefulWidget {
  const CatalogShelf({
    super.key,
    required this.sectionKey,
    required this.heading,
    this.failureMessage,
    required this.load,
    required this.cardBuilder,
    required this.reloadToken,
    this.rereads = 0,
    this.rowHeight = _shelfHeight,
    this.skeleton,
    this.action,
    this.frameFor,
    this.failureFrameFor,
    this.ageRatingOf,
  });

  /// Names this section on screen, and its loading, failure, and retry states.
  final String sectionKey;

  final String heading;

  /// What the shelf says about a failure it has no closer words for. A request
  /// that could not reach the API is reported as that instead.
  ///
  /// `null` takes the shelf away on a failure the way an empty answer does,
  /// for a row that is a suggestion under something else rather than a part
  /// of the screen a reader came for: a notice and a retry there would stand
  /// in for a row they were never told to expect.
  final String? failureMessage;

  /// Reads the cards, in `locale`, the app's resolved locale as a BCP 47 tag.
  final Future<List<T>> Function(CatalogRepository catalog, String locale) load;

  final Widget Function(BuildContext context, T item) cardBuilder;

  /// Reloads the shelf whenever it changes: it names whatever the row is
  /// answered for, such as the reader, the genre, or the pulls to refresh
  /// behind it.
  final String reloadToken;

  /// Reads the cards again whenever it changes, with the ones on screen left
  /// standing until the answer, for a row whose reader has moved on since. A
  /// failure keeps them.
  final int rereads;

  /// How tall the row of cards stands, which its skeleton reserves as well.
  final double rowHeight;

  /// What stands in the row while it is read. Cover-sized cards when `null`.
  final Widget? skeleton;

  /// A way out of the shelf beside its heading, shown once it has cards.
  final Widget? action;

  /// The heading and the way out for the cards [load] answered with, for a
  /// shelf that reads one of two lists and has to say which one it shows.
  /// [heading] and [action] when `null`, and while there are no cards yet.
  final ShelfFrame Function(List<T> items)? frameFor;

  /// The heading and the failure copy for a [ShelfReadFailure] [load] threw,
  /// by the list it names. [heading] and [failureMessage] when `null`, and for
  /// a plain [CatalogFailure].
  final ShelfFailureFrame Function(Object list)? failureFrameFor;

  /// The rating of the series a card shows, for a shelf that leaves out what
  /// this install has not confirmed, as [showsAgeRated] decides. A shelf whose
  /// every card is left out goes the way an empty one does. `null` keeps
  /// every card.
  final SeriesAgeRating? Function(T item)? ageRatingOf;

  @override
  State<CatalogShelf<T>> createState() => _CatalogShelfState<T>();
}

class _CatalogShelfState<T> extends State<CatalogShelf<T>> {
  /// What the API answered, and `null` while a read is still in flight.
  List<T>? _items;
  CatalogFailure? _failure;

  /// The list a [ShelfReadFailure] named, and `null` for any other failure.
  Object? _failedList;

  CatalogRepository? _catalog;
  String? _locale;

  /// Counts the reads this shelf has started, so an answer to one it has
  /// stopped waiting for — a retry, or a reader who signed out meanwhile —
  /// cannot land on the screen.
  var _reads = 0;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final catalog = CatalogScope.of(context);
    final locale = Localizations.localeOf(context).toLanguageTag();
    if (identical(catalog, _catalog) && locale == _locale) {
      return;
    }
    _catalog = catalog;
    _locale = locale;
    _load();
  }

  @override
  void didUpdateWidget(covariant CatalogShelf<T> oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.reloadToken != oldWidget.reloadToken) {
      _load();
    } else if (widget.rereads != oldWidget.rereads) {
      if (_items == null) {
        _load();
      } else {
        unawaited(_read(++_reads, _catalog!, _locale!));
      }
    }
  }

  void _load() {
    _items = null;
    _failure = null;
    _failedList = null;
    unawaited(_read(++_reads, _catalog!, _locale!));
  }

  Future<void> _read(int read, CatalogRepository catalog, String locale) async {
    List<T>? items;
    CatalogFailure? failure;
    Object? failedList;
    try {
      items = await widget.load(catalog, locale);
    } on CatalogFailure catch (error) {
      failure = error;
    } on ShelfReadFailure catch (error) {
      failure = error.failure;
      failedList = error.list;
    }
    if (!mounted || read != _reads) {
      return;
    }
    if (failure != null && _items != null) {
      // The cards on screen are a better answer than a notice in their place.
      return;
    }
    setState(() {
      _items = items;
      _failure = failure;
      _failedList = failedList;
    });
  }

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    final failure = _failure;
    if (failure != null) {
      final failedList = _failedList;
      final frame = failedList == null
          ? null
          : widget.failureFrameFor?.call(failedList);
      final failureMessage = frame?.failureMessage ?? widget.failureMessage;
      if (failureMessage == null) {
        return const SizedBox.shrink();
      }
      return _ShelfFrame(
        heading: frame?.heading ?? widget.heading,
        child: RetryRow(
          sectionKey: widget.sectionKey,
          message: catalogFailureCopy(messages, failure, failureMessage),
          onRetry: () => setState(_load),
          failure: failure,
        ),
      );
    }
    final read = _items;
    if (read == null) {
      return _ShelfFrame(
        heading: widget.heading,
        child: widget.skeleton ?? _ShelfSkeleton(sectionKey: widget.sectionKey),
      );
    }
    final ageRatingOf = widget.ageRatingOf;
    final items = ageRatingOf == null
        ? read
        : ageRatedVisible(context, read, ageRatingOf);
    if (items.isEmpty) {
      return const SizedBox.shrink();
    }
    final frame =
        widget.frameFor?.call(items) ??
        (heading: widget.heading, action: widget.action);
    // The section is named only once it is showing its cards, so a screen that
    // has it and a screen still waiting on it are told apart by the same key.
    return _ShelfFrame(
      key: ValueKey(widget.sectionKey),
      heading: frame.heading,
      action: frame.action,
      child: SizedBox(
        height: widget.rowHeight,
        child: ListView.separated(
          scrollDirection: Axis.horizontal,
          padding: const EdgeInsets.symmetric(horizontal: 16),
          itemCount: items.length,
          separatorBuilder: (context, index) => const SizedBox(width: 12),
          itemBuilder: (context, index) =>
              widget.cardBuilder(context, items[index]),
        ),
      ),
    );
  }
}

/// The heading every state of a shelf stands under.
class _ShelfFrame extends StatelessWidget {
  const _ShelfFrame({
    super.key,
    required this.heading,
    required this.child,
    this.action,
  });

  final String heading;
  final Widget child;
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    final action = this.action;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (action == null)
          SectionHeading(heading)
        else
          Row(
            children: [
              Expanded(child: SectionHeading(heading)),
              Padding(
                padding: const EdgeInsetsDirectional.only(end: 8, top: 8),
                child: action,
              ),
            ],
          ),
        child,
      ],
    );
  }
}

/// The heading a section of the catalog stands under.
class SectionHeading extends StatelessWidget {
  const SectionHeading(this.text, {super.key});

  final String text;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 8),
      child: AutospacedText(
        text,
        style: Theme.of(context).textTheme.titleMedium,
      ),
    );
  }
}

/// What a shelf shows while its page is still in flight: cards the size the
/// real ones will be.
class _ShelfSkeleton extends StatelessWidget {
  const _ShelfSkeleton({required this.sectionKey});

  final String sectionKey;

  @override
  Widget build(BuildContext context) {
    final colors = Theme.of(context).colorScheme;
    return SizedBox(
      key: ValueKey('$sectionKey-loading'),
      height: _shelfHeight,
      child: ListView.separated(
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.symmetric(horizontal: 16),
        // Nothing here is reachable, and the row under it is the one the
        // reader will scroll.
        physics: const NeverScrollableScrollPhysics(),
        itemCount: skeletonCardCount(context, cardWidth: SeriesShelfCard.width),
        separatorBuilder: (context, index) => const SizedBox(width: 12),
        itemBuilder: (context, index) => SizedBox(
          width: SeriesShelfCard.width,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              AspectRatio(
                aspectRatio: SeriesShelfCard.coverAspectRatio,
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    color: colors.surfaceContainerHighest,
                    borderRadius: BorderRadius.circular(8),
                  ),
                ),
              ),
              const SizedBox(height: 12),
              SkeletonLine(color: colors.surfaceContainerHighest, width: 108),
              const SizedBox(height: 8),
              SkeletonLine(color: colors.surfaceContainerHighest, width: 72),
            ],
          ),
        ),
      ),
    );
  }
}

/// How many cards [cardWidth] wide, 12 pixels apart, a skeleton row holds:
/// enough to reach the far edge of the window, which is what tells the reader
/// the row scrolls before it holds anything, on a phone and a tablet alike.
int skeletonCardCount(BuildContext context, {required double cardWidth}) =>
    (MediaQuery.sizeOf(context).width / (cardWidth + 12)).ceil();

/// One line of text in a skeleton, before the text has been read.
class SkeletonLine extends StatelessWidget {
  const SkeletonLine({super.key, required this.color, required this.width});

  final Color color;
  final double width;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: width,
      height: 10,
      decoration: BoxDecoration(
        color: color,
        borderRadius: BorderRadius.circular(4),
      ),
    );
  }
}

/// One card of a shelf: the cover of a series, its title, and one line under
/// it. A rated series carries its [AgeRatingBadge] in the corner of the cover,
/// where it takes none of the height the shelf reserves for the text.
///
/// It is [width] wide, or as wide as its parent leaves it where that is less.
class SeriesShelfCard extends StatelessWidget {
  const SeriesShelfCard({
    super.key,
    required this.series,
    this.subtitle,
    required this.onTap,
    this.rank,
  });

  /// Width of one card on a shelf, and the shape its cover is cut to.
  static const width = 132.0;
  static const coverAspectRatio = 3 / 4;

  /// How tall a row reserves for cards [cardWidth] wide.
  static double heightAt(double cardWidth) =>
      cardWidth / coverAspectRatio + _shelfCardTextHeight;

  final SeriesItem series;

  /// The second line: the episode a reader would continue from, or who the
  /// series is credited to. `null` leaves the line off.
  final Widget? subtitle;

  final VoidCallback onTap;

  /// The position a ranking snapshot gave the series, drawn over its cover.
  /// `null` on a shelf that is not a chart.
  final int? rank;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final rank = this.rank;
    final subtitle = this.subtitle;
    final rated =
        AppMessages.of(context).seriesAgeRatingLabel(series.ageRating) != null;
    return MergeSemantics(
      // A button the way a ListTile row is, which InkWell alone does not say.
      child: Semantics(
        button: true,
        child: SizedBox(
          width: width,
          child: InkWell(
            onTap: onTap,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Stack(
                  children: [
                    EyeCatchCover(
                      kind: 'series',
                      id: series.id,
                      variants: series.eyeCatchVariants,
                      requestHeaders: series.imageRequestHeaders,
                      preferredTypes: const [eyeCatchPortrait],
                      aspectRatio: coverAspectRatio,
                    ),
                    if (rank != null) _RankBadge(rank),
                    // The opposite corner from the position, which is drawn on
                    // the left whichever way the text runs.
                    if (rated)
                      Positioned(
                        top: 4,
                        right: 4,
                        child: AgeRatingBadge(
                          key: ValueKey('series-card-age-rating-${series.id}'),
                          rating: series.ageRating,
                        ),
                      ),
                  ],
                ),
                const SizedBox(height: 8),
                Flexible(
                  child: AutospacedText(
                    series.title,
                    locale: series.textLocale,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: theme.textTheme.bodyMedium,
                  ),
                ),
                if (subtitle != null)
                  Flexible(
                    child: DefaultTextStyle.merge(
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: theme.textTheme.bodySmall?.copyWith(
                        color: theme.colorScheme.onSurfaceVariant,
                      ),
                      child: subtitle,
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// The position a chart gave a series, in the corner of its cover.
class _RankBadge extends StatelessWidget {
  const _RankBadge(this.rank);

  final int rank;

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    final theme = Theme.of(context);
    return Positioned(
      top: 4,
      left: 4,
      child: DecoratedBox(
        decoration: BoxDecoration(
          color: theme.colorScheme.primary,
          borderRadius: BorderRadius.circular(6),
        ),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
          child: AutospacedText(
            messages.formatInteger(rank),
            // The figure alone is what fits the badge, and a screen reader is
            // told what it counts.
            semanticsLabel: messages.rankingRankPosition(rank: rank),
            style: theme.textTheme.labelMedium?.copyWith(
              color: theme.colorScheme.onPrimary,
              fontWeight: FontWeight.bold,
            ),
          ),
        ),
      ),
    );
  }
}
