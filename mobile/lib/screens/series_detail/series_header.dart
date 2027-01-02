import 'package:material_ui/material_ui.dart';
import 'package:publira/auth/auth_scope.dart';
import 'package:publira/catalog/creator_credits.dart';
import 'package:publira/catalog/eye_catch.dart';
import 'package:publira/catalog/eye_catch_cover.dart';
import 'package:publira/follow/follow_control.dart';
import 'package:publira/follow/follow_repository.dart';
import 'package:publira/l10n/formatting.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/models/follow.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/navigation/app_tabs.dart';
import 'package:publira/purchase/purchase_repository.dart';
import 'package:publira/router.dart';
import 'package:publira/typography/autospaced_text.dart';

/// What stands above a series' volumes and episodes: how a checkout just
/// ended, its cover, title, credits, rating, and classification, the way into
/// reading it, and its synopsis.
///
/// A sliver, so that a row below the fold is built once the reader nears it.
class SeriesHeader extends StatelessWidget {
  const SeriesHeader({
    super.key,
    required this.series,
    required this.nextEpisodeScheduledAt,
    required this.checkout,
    required this.checkoutRecorded,
    required this.ownRating,
    required this.ownRatingFailed,
    required this.offer,
    required this.onRead,
    required this.onCheckAgain,
  });

  final SeriesItem series;

  /// When the next episode is to be published, or `null` when none is
  /// scheduled.
  final DateTime? nextEpisodeScheduledAt;

  /// How a checkout the browser has just handed back ended, or `null` for a
  /// reader who comes from none.
  final CheckoutOutcome? checkout;

  /// Whether what a successful [checkout] paid for is the reader's now.
  final bool checkoutRecorded;

  /// This reader's own rating, or `null` when there is none to show.
  final double? ownRating;

  /// Whether [ownRating] could not be read.
  final bool ownRatingFailed;

  /// The episode this reader is invited to read, or `null` for a series with
  /// none.
  final ContinueOffer? offer;

  /// Opens the episode of [offer].
  final ValueChanged<EpisodeItem> onRead;

  /// Reads again what the reader holds, for a payment being confirmed.
  final VoidCallback onCheckAgain;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final messages = AppMessages.of(context);
    final fallbackLanguage = series.fallbackLanguage(
      Localizations.localeOf(context),
    );
    // A build with no follow repository offers none of this, so neither the
    // control nor the author rows it would sit in are put on the screen.
    final follows = FollowScope.maybeOf(context) != null;
    final offer = this.offer;
    final header = SliverList.list(
      children: [
        if (fallbackLanguage != null)
          Padding(
            padding: const EdgeInsets.only(bottom: 16),
            child: AutospacedText(
              messages.seriesFallbackNotice(language: fallbackLanguage),
              key: const ValueKey('series-fallback-notice'),
              style: theme.textTheme.bodyMedium?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ),
          ),
        // 16:9 is the shape of the rendition, and on a phone it is what the
        // banner takes. The cap is for the wide screen a tablet or a
        // desktop window gives it, where the same ratio would push the
        // synopsis and the episodes off the first screen.
        ConstrainedBox(
          constraints: const BoxConstraints(maxHeight: 220),
          child: EyeCatchCover(
            kind: 'series',
            id: series.id,
            variants: series.eyeCatchVariants,
            requestHeaders: series.imageRequestHeaders,
            preferredTypes: const [eyeCatchLandscape, eyeCatchPortrait],
            aspectRatio: 16 / 9,
          ),
        ),
        const SizedBox(height: 16),
        AutospacedText(
          series.title,
          locale: series.textLocale,
          style: theme.textTheme.headlineSmall,
        ),
        const SizedBox(height: 8),
        _SeriesRating(
          series: series,
          ownRating: ownRating,
          ownRatingFailed: ownRatingFailed,
        ),
        if (series.creators.isNotEmpty) ...[
          const SizedBox(height: 4),
          CreatorCredits(
            key: const ValueKey('series-creators'),
            credits: series.creators,
            style: theme.textTheme.bodyMedium,
            onCreatorTap: (creator) =>
                context.pushInTab(AppRoutes.creatorDetailPath(creator.id)),
          ),
        ],
        const SizedBox(height: 8),
        AutospacedText(
          messages.seriesEpisodeCount(count: series.episodeCount),
          style: theme.textTheme.labelLarge?.copyWith(
            color: theme.colorScheme.primary,
          ),
        ),
        _SeriesClassification(
          series: series,
          nextEpisodeScheduledAt: nextEpisodeScheduledAt,
        ),
        _SeriesGenresAndTags(series: series),
        // The way into the work: the episode this reader stopped in or is due
        // next, and the first one for a guest and for a reader who has read
        // nothing yet. It takes the tenant's secondary colour, as the
        // storefront's does, so it is not one more button like the follow
        // control under it.
        if (offer != null) ...[
          const SizedBox(height: 16),
          FilledButton(
            key: const ValueKey('series-reading-action'),
            style: FilledButton.styleFrom(
              backgroundColor: theme.colorScheme.secondary,
              foregroundColor: theme.colorScheme.onSecondary,
            ),
            onPressed: () => onRead(offer.episode),
            child: AutospacedText(
              offer.isContinuation
                  ? messages.seriesContinueReading
                  : messages.seriesReadFromFirst,
            ),
          ),
        ],
        if (follows) ...[
          const SizedBox(height: 16),
          FollowControl(
            kind: FollowTargetKind.series,
            targetId: series.internalId,
            targetName: series.title,
          ),
        ],
        if (series.description.isNotEmpty) ...[
          const SizedBox(height: 16),
          AutospacedText(
            series.description,
            locale: series.textLocale,
            style: theme.textTheme.bodyLarge,
          ),
        ],
        // Each author is followed on their own, and the row opens the author.
        if (follows && series.creators.isNotEmpty) ...[
          const SizedBox(height: 24),
          AutospacedText(
            messages.seriesCreatorsHeading,
            style: theme.textTheme.titleMedium,
          ),
          const SizedBox(height: 8),
          // A person credited in two roles is still one person to follow.
          for (final creator in {
            for (final credit in series.creators) credit.id: credit,
          }.values)
            ListTile(
              key: ValueKey('series-creator-${creator.id}'),
              contentPadding: EdgeInsets.zero,
              title: AutospacedText(creator.name),
              trailing: FollowControl(
                kind: FollowTargetKind.creator,
                targetId: creator.internalId,
                targetName: creator.name,
              ),
              onTap: () =>
                  context.pushInTab(AppRoutes.creatorDetailPath(creator.id)),
            ),
        ],
      ],
    );
    return SliverMainAxisGroup(
      slivers: [
        // Outside the list, which answers a row put in above the ones it has
        // laid out by scrolling down past it: a reader taken back to the top
        // for the notice would be left just below it.
        if (_checkoutNotice(context) case final notice?)
          SliverToBoxAdapter(
            child: Padding(
              padding: const EdgeInsets.only(bottom: 16),
              child: notice,
            ),
          ),
        header,
      ],
    );
  }

  /// What the screen says to a reader the browser has just sent back from a
  /// checkout of a volume or of the rest of the series, and `null` for any
  /// other reader.
  ///
  /// A success is worded as a payment still being applied until the purchase
  /// is recorded, which the payment provider's notification does and the
  /// browser's return does not wait for.
  Widget? _checkoutNotice(BuildContext context) {
    final messages = AppMessages.of(context);
    final theme = Theme.of(context);
    return switch (checkout) {
      CheckoutOutcome.success when !AuthScope.of(context).isSignedIn => null,
      CheckoutOutcome.success when checkoutRecorded => AutospacedText(
        key: const ValueKey('series-checkout-complete'),
        messages.seriesCheckoutComplete,
        style: theme.textTheme.bodyMedium,
      ),
      CheckoutOutcome.success => Column(
        key: const ValueKey('series-checkout-confirming'),
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          AutospacedText(
            messages.seriesCheckoutSuccess,
            style: theme.textTheme.bodyMedium,
          ),
          const SizedBox(height: 8),
          OutlinedButton(
            key: const ValueKey('series-checkout-check-again'),
            onPressed: onCheckAgain,
            child: AutospacedText(messages.purchaseCheckAgain),
          ),
        ],
      ),
      CheckoutOutcome.cancelled => AutospacedText(
        key: const ValueKey('series-checkout-cancelled'),
        messages.purchaseCancelled,
        style: theme.textTheme.bodyMedium,
      ),
      null => null,
    };
  }
}

/// The label, status, age rating, and schedule of a series, and when its next
/// episode is out, and nothing for a series that has none of them.
class _SeriesClassification extends StatelessWidget {
  const _SeriesClassification({
    required this.series,
    required this.nextEpisodeScheduledAt,
  });

  final SeriesItem series;
  final DateTime? nextEpisodeScheduledAt;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final messages = AppMessages.of(context);
    if (series.labelName.isEmpty &&
        series.status == null &&
        series.scheduleWeekdays.isEmpty &&
        nextEpisodeScheduledAt == null &&
        messages.seriesAgeRatingLabel(series.ageRating) == null) {
      return const SizedBox.shrink();
    }
    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: Wrap(
        key: const ValueKey('series-classification'),
        spacing: 8,
        runSpacing: 8,
        crossAxisAlignment: WrapCrossAlignment.center,
        children: [
          if (series.labelName.isNotEmpty) _SeriesLabel(series: series),
          if (series.status != null)
            AutospacedText(
              key: const ValueKey('series-status'),
              messages.seriesStatusLabel(series.status!),
              style: theme.textTheme.labelLarge,
            ),
          if (messages.seriesAgeRatingLabel(series.ageRating)
              case final rating?)
            AutospacedText(
              key: const ValueKey('series-age-rating'),
              rating,
              style: theme.textTheme.labelLarge?.copyWith(
                color: theme.colorScheme.error,
              ),
            ),
          if (series.scheduleWeekdays.isNotEmpty)
            AutospacedText(
              key: const ValueKey('series-schedule'),
              messages.seriesSchedule(
                weekdays: messages.formatList([
                  for (final weekday in series.scheduleWeekdays)
                    messages.formatWeekday(weekday),
                ]),
              ),
              style: theme.textTheme.bodyMedium?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ),
          if (nextEpisodeScheduledAt case final scheduledAt?)
            AutospacedText(
              key: const ValueKey('series-next-episode'),
              messages.seriesNextEpisodeScheduled(
                date: messages.formatDateTimeWithWeekday(scheduledAt),
              ),
              style: theme.textTheme.bodyMedium?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
              ),
            ),
        ],
      ),
    );
  }
}

/// Where a reader goes next when this work is not the one: the tenant's own
/// genres first, then the words an editor wrote on the series, told apart by
/// the mark in front of a tag. Nothing for a series with neither.
class _SeriesGenresAndTags extends StatelessWidget {
  const _SeriesGenresAndTags({required this.series});

  final SeriesItem series;

  @override
  Widget build(BuildContext context) {
    if (series.genres.isEmpty && series.tags.isEmpty) {
      return const SizedBox.shrink();
    }
    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: Wrap(
        key: const ValueKey('series-genres-tags'),
        spacing: 8,
        runSpacing: 8,
        children: [
          for (final genre in series.genres)
            ActionChip(
              key: ValueKey('series-genre-${genre.id}'),
              label: AutospacedText(genre.name, locale: genre.textLocale),
              visualDensity: VisualDensity.compact,
              onPressed: () =>
                  context.pushInTab(AppRoutes.genreDetailPath(genre.id)),
            ),
          for (final tag in series.tags)
            ActionChip(
              key: ValueKey('series-tag-${tag.slug}'),
              avatar: const Icon(Icons.tag),
              label: AutospacedText(tag.name),
              visualDensity: VisualDensity.compact,
              onPressed: () =>
                  context.pushInTab(AppRoutes.tagDetailPath(tag.slug)),
            ),
        ],
      ),
    );
  }
}

/// The label a series is published under, which leads to the label's other
/// series. A copy saved on this device before the label's public id was kept
/// names it and leads nowhere, since the screen is addressed by that id.
class _SeriesLabel extends StatelessWidget {
  const _SeriesLabel({required this.series});

  final SeriesItem series;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    if (series.labelId.isEmpty) {
      return AutospacedText(
        key: const ValueKey('series-label'),
        series.labelName,
        style: theme.textTheme.labelLarge,
      );
    }
    return TextButton(
      key: const ValueKey('series-label'),
      style: TextButton.styleFrom(
        padding: EdgeInsets.zero,
        textStyle: theme.textTheme.labelLarge,
        visualDensity: VisualDensity.compact,
      ),
      onPressed: () =>
          context.pushInTab(AppRoutes.labelDetailPath(series.labelId)),
      child: AutospacedText(series.labelName),
    );
  }
}

/// The series' rating from every reader who reacted to it, this reader's own
/// beside it, and how a rating comes about, which the storefront says under
/// both too: a series is rated through its episodes, never directly.
class _SeriesRating extends StatelessWidget {
  const _SeriesRating({
    required this.series,
    required this.ownRating,
    required this.ownRatingFailed,
  });

  final SeriesItem series;
  final double? ownRating;
  final bool ownRatingFailed;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final messages = AppMessages.of(context);
    final style = theme.textTheme.bodyMedium?.copyWith(
      color: theme.colorScheme.onSurfaceVariant,
    );
    final figures = [
      if (series.ratingCount > 0)
        AutospacedText(
          key: const ValueKey('series-rating'),
          messages.seriesRating(
            average: messages.formatRatingAverage(series.ratingAverage),
            count: series.ratingCount,
          ),
          style: style,
        ),
      if (ownRating case final rating?)
        AutospacedText(
          key: const ValueKey('series-rating-own'),
          messages.seriesRatingOwn(
            average: messages.formatRatingAverage(rating),
          ),
          style: style,
        ),
      if (ownRatingFailed)
        AutospacedText(
          key: const ValueKey('series-rating-own-failed'),
          messages.seriesRatingOwnFailed,
          style: style,
        ),
    ];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (figures.isNotEmpty) ...[
          Wrap(spacing: 16, runSpacing: 4, children: figures),
          const SizedBox(height: 4),
        ],
        AutospacedText(
          key: const ValueKey('series-rating-explanation'),
          messages.seriesRatingExplanation,
          style: style,
        ),
      ],
    );
  }
}
