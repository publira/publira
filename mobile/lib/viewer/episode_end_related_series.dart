import 'dart:math';

import 'package:material_ui/material_ui.dart';
import 'package:publira/catalog/catalog_repository.dart';
import 'package:publira/catalog/catalog_shelf.dart';
import 'package:publira/catalog/creator_credits.dart';
import 'package:publira/catalog/one_off_read.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/typography/autospaced_text.dart';

/// As many covers as fit side by side on a phone, the number the storefront
/// shows at the end of an episode.
///
/// The row does not scroll: it stands in the reader's pager, and a row that
/// took sideways drags would keep the reader from swiping back to the pages.
const _relatedSeriesLimit = 3;

const _cardGap = 12.0;

/// The series a reader may go on to from the last published episode of the
/// series named by [seriesInternalId], most related first.
///
/// The row takes its heading and the space above it along when there is
/// nothing to suggest, whether the API answered no series or could not be
/// asked: the panel is whole without it, as the series screen is without its
/// own row.
class EpisodeEndRelatedSeries extends StatefulWidget {
  const EpisodeEndRelatedSeries({
    super.key,
    required this.seriesInternalId,
    required this.onOpen,
  });

  final String seriesInternalId;

  /// Opens the series the reader took.
  final ValueChanged<SeriesItem> onOpen;

  @override
  State<EpisodeEndRelatedSeries> createState() =>
      _EpisodeEndRelatedSeriesState();
}

class _EpisodeEndRelatedSeriesState extends State<EpisodeEndRelatedSeries> {
  late Future<List<SeriesItem>> _future;
  CatalogRepository? _catalog;
  String? _locale;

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
  void didUpdateWidget(covariant EpisodeEndRelatedSeries oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.seriesInternalId != oldWidget.seriesInternalId) {
      _load();
    }
  }

  void _load() {
    _future = _catalog!.listRelatedSeries(
      widget.seriesInternalId,
      limit: _relatedSeriesLimit,
      locale: _locale!,
    );
  }

  @override
  Widget build(BuildContext context) {
    return OneOffReadBuilder<List<SeriesItem>>(
      future: _future,
      builder: (context, read) => switch (read) {
        OneOffReadLoading() => const _RelatedRow(
          key: ValueKey('episode-end-related-loading'),
          cards: [_CardSkeleton(), _CardSkeleton(), _CardSkeleton()],
        ),
        OneOffReadLoaded(:final value) when value.isNotEmpty => _RelatedRow(
          key: const ValueKey('episode-end-related'),
          cards: [
            for (final series in value)
              SeriesShelfCard(
                key: ValueKey('episode-end-related-${series.id}'),
                series: series,
                subtitle: series.creators.isEmpty
                    ? null
                    : CreatorCredits(credits: series.creators),
                onTap: () => widget.onOpen(series),
              ),
          ],
        ),
        _ => const SizedBox.shrink(),
      },
    );
  }
}

/// The heading and the row of [cards] under it, drawn on the reader's black.
class _RelatedRow extends StatelessWidget {
  const _RelatedRow({super.key, required this.cards});

  final List<Widget> cards;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.only(top: 24, bottom: 12),
      // The cards take their colours from the theme, whose text is dark under
      // a light one.
      child: Theme(
        data: theme.copyWith(
          colorScheme: theme.colorScheme.copyWith(
            onSurface: Colors.white,
            onSurfaceVariant: Colors.white70,
            surfaceContainerHighest: Colors.white12,
          ),
          textTheme: theme.textTheme.apply(
            bodyColor: Colors.white,
            displayColor: Colors.white,
          ),
        ),
        child: Column(
          children: [
            AutospacedText(
              AppMessages.of(context).seriesRelatedHeading,
              textAlign: TextAlign.center,
              style: theme.textTheme.titleMedium?.copyWith(
                color: Colors.white70,
              ),
            ),
            const SizedBox(height: 12),
            LayoutBuilder(
              builder: (context, constraints) {
                const gaps = _cardGap * (_relatedSeriesLimit - 1);
                final cardWidth = min(
                  SeriesShelfCard.width,
                  (constraints.maxWidth - gaps) / _relatedSeriesLimit,
                );
                return SizedBox(
                  height: SeriesShelfCard.heightAt(cardWidth),
                  child: Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    spacing: _cardGap,
                    children: [
                      for (final card in cards)
                        SizedBox(width: cardWidth, child: card),
                    ],
                  ),
                );
              },
            ),
          ],
        ),
      ),
    );
  }
}

/// A card still to come: its cover, and a line for its title.
class _CardSkeleton extends StatelessWidget {
  const _CardSkeleton();

  @override
  Widget build(BuildContext context) {
    return const Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        AspectRatio(
          aspectRatio: SeriesShelfCard.coverAspectRatio,
          child: DecoratedBox(
            decoration: BoxDecoration(
              color: Colors.white12,
              borderRadius: BorderRadius.all(Radius.circular(8)),
            ),
          ),
        ),
        SizedBox(height: 12),
        SkeletonLine(color: Colors.white12, width: 72),
      ],
    );
  }
}
