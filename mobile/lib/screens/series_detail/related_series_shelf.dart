import 'package:material_ui/material_ui.dart';
import 'package:publira/catalog/catalog_shelf.dart';
import 'package:publira/catalog/creator_credits.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/navigation/app_tabs.dart';
import 'package:publira/router.dart';

/// As many related series as every shelf of the catalog holds, so the row
/// scrolls the same distance as they do.
const _relatedSeriesLimit = 10;

/// The tenant's other series, most related first, as the storefront's series
/// page lists them under the series: where a reader goes on to once this one
/// is not, or no longer, the one.
///
/// A suggestion is worth nothing to say nothing about, so the row and its
/// heading are drawn only when the API answers with series. A tenant with this
/// one series alone is shown no row, and neither is a reader whose read
/// failed: the screen they came for is whole without it, as the storefront's
/// page is.
class RelatedSeriesShelf extends StatelessWidget {
  const RelatedSeriesShelf({super.key, required this.series});

  final SeriesItem series;

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    return CatalogShelf<SeriesItem>(
      sectionKey: 'series-related',
      heading: messages.seriesRelatedHeading,
      // Nothing in the row depends on who is reading, so a sign-in or a
      // sign-out leaves it as it is.
      reloadToken: series.internalId,
      // A copy saved on this device before the internal id was kept names no
      // series the API can score against.
      load: (catalog, locale) async => series.internalId.isEmpty
          ? const []
          : catalog.listRelatedSeries(
              series.internalId,
              limit: _relatedSeriesLimit,
              locale: locale,
            ),
      cardBuilder: (context, item) => SeriesShelfCard(
        key: ValueKey('series-related-${item.id}'),
        series: item,
        subtitle: item.creators.isEmpty
            ? null
            : CreatorCredits(credits: item.creators),
        onTap: () => context.pushInTab(AppRoutes.seriesDetailPath(item.id)),
      ),
    );
  }
}
