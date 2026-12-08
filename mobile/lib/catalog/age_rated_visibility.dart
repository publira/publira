import 'package:material_ui/material_ui.dart';
import 'package:publira/l10n/formatting.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/settings/age_rating_confirmation.dart';
import 'package:publira/typography/autospaced_text.dart';

/// Whether a series rated [rating] may stand in a list that hides what this
/// install has not confirmed, as the storefront's `AgeRatedVisibility`
/// decides it.
///
/// The home shelves, search, the recommendations, and the reader's own history
/// hide a rated series until then, so a first-time visitor does not meet its
/// cover and its synopsis before the `AgeRatingGate` asks. The lists of a
/// label, an author, a genre, or a tag keep it, under its badge: they are the
/// way to the series page, where the reader confirms.
///
/// Until the stored confirmation is restored the install counts as
/// unconfirmed, so a rated cover never flashes on before it is read. A list
/// calling this depends on [AgeRatingConfirmationScope], and is built again
/// once the reader confirms.
bool showsAgeRated(BuildContext context, SeriesAgeRating? rating) =>
    ageRatingMeetsConfirmation(
      rating,
      AgeRatingConfirmationScope.of(context).confirmed,
    );

/// The [items] of a list that stand on screen, in their order: those whose
/// rating, as [ratingOf] reads it, [showsAgeRated] lets through.
///
/// A list drops the hidden rows before it lays out the rest, rather than
/// building each one as nothing, so no gap and no doubled divider marks where
/// a row was.
List<T> ageRatedVisible<T>(
  BuildContext context,
  List<T> items,
  SeriesAgeRating? Function(T item) ratingOf,
) {
  final confirmed = AgeRatingConfirmationScope.of(context).confirmed;
  return [
    for (final item in items)
      if (ageRatingMeetsConfirmation(ratingOf(item), confirmed)) item,
  ];
}

/// Says that search left rated results out, as the storefront's
/// `AgeRatedHiddenNotice` does: a keyword whose every match is rated would
/// otherwise read as one nothing matched. The list it stands over shows it
/// only when [ageRatedVisible] dropped a row.
class AgeRatedHiddenNotice extends StatelessWidget {
  const AgeRatedHiddenNotice({super.key, required this.sectionKey});

  /// Names the notice on screen, as `<sectionKey>-age-rated-hidden`.
  final String sectionKey;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Padding(
      key: ValueKey('$sectionKey-age-rated-hidden'),
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
      child: AutospacedText(
        AppMessages.of(context).searchAgeRatedHidden,
        style: theme.textTheme.bodySmall?.copyWith(
          color: theme.colorScheme.onSurfaceVariant,
        ),
      ),
    );
  }
}

/// The mark a rated series carries on a card, as the storefront's
/// `AgeRatingBadge`: R15 in the warning's colours, R18 in the stronger stop.
///
/// All-ages and unspecified series show nothing, since a mark on every cover
/// would stop meaning the ones that carry one; so does a rating this build
/// does not know, which has no name to show.
class AgeRatingBadge extends StatelessWidget {
  const AgeRatingBadge({super.key, required this.rating});

  final SeriesAgeRating? rating;

  @override
  Widget build(BuildContext context) {
    final label = AppMessages.of(context).seriesAgeRatingLabel(rating);
    if (label == null) {
      return const SizedBox.shrink();
    }
    final colors = Theme.of(context).colorScheme;
    final (background, foreground) = rating == SeriesAgeRating.r18
        ? (colors.error, colors.onError)
        : (colors.errorContainer, colors.onErrorContainer);
    return DecoratedBox(
      decoration: BoxDecoration(
        color: background,
        borderRadius: BorderRadius.circular(6),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
        child: AutospacedText(
          label,
          style: Theme.of(
            context,
          ).textTheme.labelSmall?.copyWith(color: foreground),
        ),
      ),
    );
  }
}
