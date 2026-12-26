import 'package:material_ui/material_ui.dart';
import 'package:publira/catalog/age_rated_visibility.dart';
import 'package:publira/catalog/creator_credits.dart';
import 'package:publira/catalog/eye_catch.dart';
import 'package:publira/catalog/eye_catch_cover.dart';
import 'package:publira/l10n/formatting.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/navigation/app_tabs.dart';
import 'package:publira/router.dart';
import 'package:publira/typography/autospaced_text.dart';

/// One row of a vertical list of series: the catalog itself, and the search
/// results, which are the same catalog answered for a keyword.
///
/// A rated series carries its [AgeRatingBadge]. Its synopsis stays off the row
/// until this install has confirmed the rating, since the lists of a label, an
/// author, a genre, or a tag show the row before it is: the synopsis is part
/// of what the `AgeRatingGate` stands in front of.
class SeriesTile extends StatelessWidget {
  const SeriesTile({super.key, required this.series});

  final SeriesItem series;

  /// The narrowest row with room for the label beside the title: the width
  /// of the narrowest phone in common use. A phone's row is never narrower, so
  /// it keeps the label at its end; a column of a tablet's list can be, and
  /// moves the label under the lines about the series rather than squeezing
  /// the title into a sliver beside it.
  static const _labelBesideMinWidth = 360.0;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, constraints) => _tile(
        context,
        labelBeside: constraints.maxWidth >= _labelBesideMinWidth,
      ),
    );
  }

  Widget _tile(BuildContext context, {required bool labelBeside}) {
    final messages = AppMessages.of(context);
    final classification = _classification(messages, series);
    final label = _label(context, beside: labelBeside);
    final labelUnder = labelBeside ? null : label;
    final description = showsAgeRated(context, series.ageRating)
        ? series.description
        : '';
    final rated = messages.seriesAgeRatingLabel(series.ageRating) != null;
    return ListTile(
      key: ValueKey('series-tile-${series.id}'),
      // 42 is the widest a 3:4 box can be and still stand inside the 56 pixels
      // ListTile allows its leading widget; a taller one is squeezed back to
      // this width anyway.
      leading: SizedBox(
        width: 42,
        child: EyeCatchCover(
          kind: 'series',
          id: series.id,
          variants: series.eyeCatchVariants,
          requestHeaders: series.imageRequestHeaders,
          preferredTypes: const [eyeCatchPortrait],
          aspectRatio: 3 / 4,
        ),
      ),
      title: AutospacedText(series.title, locale: series.textLocale),
      subtitle:
          series.creators.isEmpty &&
              classification.isEmpty &&
              description.isEmpty &&
              !rated &&
              labelUnder == null
          ? null
          : Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              mainAxisSize: MainAxisSize.min,
              children: [
                if (series.creators.isNotEmpty)
                  CreatorCredits(
                    key: ValueKey('series-tile-credits-${series.id}'),
                    credits: series.creators,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                if (classification.isNotEmpty)
                  AutospacedText.rich(
                    key: ValueKey('series-tile-classification-${series.id}'),
                    TextSpan(children: classification),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                if (description.isNotEmpty)
                  AutospacedText(
                    description,
                    locale: series.textLocale,
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                  ),
                if (rated)
                  Padding(
                    padding: const EdgeInsets.only(top: 4),
                    child: AgeRatingBadge(
                      key: ValueKey('series-tile-age-rating-${series.id}'),
                      rating: series.ageRating,
                    ),
                  ),
                ?labelUnder,
              ],
            ),
      trailing: labelBeside ? label : null,
      onTap: () => context.pushInTab(AppRoutes.seriesDetailPath(series.id)),
    );
  }

  /// The label, as a way of its own out of the row to the label's other
  /// series. A copy saved before the label's id was kept names it and leads
  /// nowhere.
  ///
  /// Under the lines about the series, the button gives up its own inset so
  /// its name starts where they do.
  Widget? _label(BuildContext context, {required bool beside}) {
    if (series.labelName.isEmpty) {
      return null;
    }
    if (series.labelId.isEmpty) {
      return AutospacedText(series.labelName);
    }
    return TextButton(
      key: ValueKey('series-tile-label-${series.id}'),
      style: beside
          ? null
          : TextButton.styleFrom(
              padding: EdgeInsets.zero,
              alignment: AlignmentDirectional.centerStart,
            ),
      onPressed: () =>
          context.pushInTab(AppRoutes.labelDetailPath(series.labelId)),
      child: AutospacedText(series.labelName),
    );
  }
}

/// Status and the first genre, which is what a tile has room for, the genre
/// in the locale it is named in. Empty when the series carries neither, which
/// leaves the line off.
List<TextSpan> _classification(AppMessages messages, SeriesItem series) {
  final parts = <TextSpan>[
    if (series.status != null)
      TextSpan(text: messages.seriesStatusLabel(series.status!)),
    if (series.genres.isNotEmpty)
      TextSpan(
        text: series.genres.first.name,
        locale: series.genres.first.textLocale,
      ),
  ];
  return [
    for (final (index, part) in parts.indexed) ...[
      if (index > 0) TextSpan(text: messages.commonDetailSeparator),
      part,
    ],
  ];
}
