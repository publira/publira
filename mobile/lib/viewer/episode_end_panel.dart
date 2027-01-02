import 'package:clock/clock.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/catalog/campaign_price_note.dart';
import 'package:publira/l10n/formatting.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/models/episode_detail.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/purchase/purchase_repository.dart';
import 'package:publira/purchase/tip_creators_button.dart';
import 'package:publira/typography/autospaced_text.dart';
import 'package:publira/viewer/episode_end_related_series.dart';
import 'package:publira/viewer/episode_reaction_control.dart';
import 'package:publira/viewer/episode_reader.dart';

/// What the reader is offered once the pages run out: the next episode
/// `GetEpisodeDetail` names, with what it costs, and the first free episode
/// after this one where that is a different episode, or, after the last
/// published episode of a series, the news that there is none yet and the
/// series related to it, a tip to the episode's Authors where the tenant takes
/// one, and the way back to the series either way.
///
/// It is a screen of the reader past the last page rather than a page of the
/// episode, so the counter along the bottom and the position the reader keeps
/// stay the pages the episode actually has.
class EpisodeEndPanel extends StatelessWidget {
  const EpisodeEndPanel({
    super.key,
    required this.detail,
    required this.nextSavedOffline,
    required this.acceptsPayments,
    required this.currency,
    this.taxIncluded = false,
    required this.onOpenNext,
    required this.onOpenComments,
    required this.onOpenSeries,
    required this.onBackToSeries,
  });

  /// The episode that just ended, which carries the one after it.
  final EpisodeDetail detail;

  /// Whether the next episode's body is already on this device, which is what
  /// tells a reader about to lose their connection that they can go on.
  final bool nextSavedOffline;

  /// Whether the tenant takes payments by its app's purchase route. Only then
  /// is a next episode sold on the website alone worded as sold there rather
  /// than by its price, and a tip offered.
  final bool acceptsPayments;

  /// The ISO 4217 code of the currency a next episode's price is shown in, the
  /// tenant's, or `null` while it could not be read, when no price is shown.
  final String? currency;

  /// Whether the tenant states a tax rate, so a next episode's price says it
  /// includes tax.
  final bool taxIncluded;

  /// Opens the episode the reader took. It is handed the neighbour this panel
  /// drew rather than reading it again, so the offer and what it opens cannot
  /// come apart.
  final ValueChanged<EpisodeNeighbor> onOpenNext;

  /// Opens the episode's comments, or `null` where the tenant takes none.
  ///
  /// This is the only way to them, and it is here rather than beside the
  /// pages on purpose: what a reader has to say about an episode comes after
  /// they have read it, and the screen past the last page is where they have.
  final VoidCallback? onOpenComments;

  /// Opens one of the related series offered after the last published episode.
  final ValueChanged<SeriesItem> onOpenSeries;

  final VoidCallback onBackToSeries;

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    final next = detail.nextEpisode;
    // The free episode is the way on for a reader who would rather not buy the
    // next one, so it is offered only when it is not that episode. It is the
    // one the read names, never one picked out of the episode list, because
    // only the read knows which free windows are open.
    final nextFree = switch (detail.nextFreeEpisode) {
      final free? when free.id != next?.id => free,
      _ => null,
    };
    // A purchase, the reader's own credit, and a plan open the body alike, so
    // the reader is told which this is. A purchase and a ticket say until when
    // they open it: the reader's own end, which the terms the episode is sold
    // on today do not tell. One whose end the read does not name says nothing
    // of an end, not that there is none, since a server that does not say
    // leaves it unnamed as well as a grant with no end.
    final source = detail.entitlementSource;
    final endsAt = detail.entitlementEndsAt;
    final access = [
      if (source == EpisodeEntitlementSource.creator)
        ('episode-end-creator-access', messages.viewerCreatorAccess),
      if (source == EpisodeEntitlementSource.subscription)
        ('episode-end-plan-access', messages.purchaseIncludedInPlan),
      // The read answers a rental as a purchase too, and a rental always ends,
      // so a purchase with an end is called one only where the episode is not
      // rented out.
      if (source == EpisodeEntitlementSource.purchase &&
          (endsAt == null || !detail.episode.isRented))
        ('episode-end-owned', messages.purchaseOwned),
      if (source == EpisodeEntitlementSource.purchase ||
          source == EpisodeEntitlementSource.accessTicket)
        if (endsAt != null)
          (
            'episode-end-access-until',
            messages.viewerAccessUntil(
              date: messages.formatDateTimeWithWeekday(endsAt),
            ),
          ),
    ];
    // A tip is given by the payment the app can take, in the tenant's
    // currency. The API refuses one from a reader the episode credits, which
    // the reaction control below is what finds out.
    final currency = this.currency;
    final tips =
        acceptsPayments &&
        currency != null &&
        detail.tipAmounts.isNotEmpty &&
        PurchaseScope.maybeOf(context) != null;
    return Center(
      key: const ValueKey('episode-end-panel'),
      child: SingleChildScrollView(
        // The reader's page controls stay overlaid at the bottom. Keep every
        // end-of-episode action, including the reaction button, above them.
        padding: const EdgeInsets.fromLTRB(24, 24, 24, readerControlsClearance),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (next == null)
              _UpToDate(seriesTitle: detail.seriesTitle)
            else
              _UpNext(
                episode: next,
                savedOffline: nextSavedOffline,
                acceptsPayments: acceptsPayments,
                currency: currency,
                taxIncluded: taxIncluded,
                onOpen: () => onOpenNext(next),
              ),
            if (nextFree != null) ...[
              const SizedBox(height: 12),
              // The card stays the reading action; this is the way around it.
              OutlinedButton(
                key: const ValueKey('episode-end-next-free'),
                style: OutlinedButton.styleFrom(
                  foregroundColor: Colors.white,
                  side: const BorderSide(color: Colors.white24),
                ),
                onPressed: () => onOpenNext(nextFree),
                child: AutospacedText(
                  messages.viewerEndNextFreeEpisode(
                    number: nextFree.orderIndex,
                  ),
                  textAlign: TextAlign.center,
                ),
              ),
            ],
            const SizedBox(height: 24),
            for (final (key, text) in access)
              AutospacedText(
                key: ValueKey(key),
                text,
                textAlign: TextAlign.center,
                style: Theme.of(
                  context,
                ).textTheme.bodyMedium?.copyWith(color: Colors.white70),
              ),
            if (access.isNotEmpty) const SizedBox(height: 24),
            EpisodeReactionControl(
              episode: detail.episode,
              uncreditedOffer: tips
                  ? TipCreatorsButton(
                      episodeInternalId: detail.episode.internalId,
                      creators: detail.creators,
                      amounts: detail.tipAmounts,
                      currency: currency,
                    )
                  : null,
            ),
            if (onOpenComments != null)
              OutlinedButton.icon(
                key: const ValueKey('episode-end-comments'),
                style: OutlinedButton.styleFrom(
                  foregroundColor: Colors.white,
                  side: const BorderSide(color: Colors.white24),
                ),
                onPressed: onOpenComments,
                icon: const Icon(Icons.mode_comment_outlined),
                label: AutospacedText(messages.commentsTitle),
              ),
            // While there is a next episode the panel makes one offer, and
            // other series beside it would turn that into a choice. A copy
            // read off the device names no series the API can score against.
            if (next == null && detail.seriesInternalId.isNotEmpty)
              EpisodeEndRelatedSeries(
                seriesInternalId: detail.seriesInternalId,
                onOpen: onOpenSeries,
              ),
            TextButton(
              key: const ValueKey('episode-end-back-to-series'),
              style: TextButton.styleFrom(foregroundColor: Colors.white70),
              onPressed: onBackToSeries,
              child: AutospacedText(messages.viewerBackToSeries),
            ),
          ],
        ),
      ),
    );
  }
}

/// The offer to read on, with what the next episode costs.
class _UpNext extends StatelessWidget {
  const _UpNext({
    required this.episode,
    required this.savedOffline,
    required this.acceptsPayments,
    required this.currency,
    required this.taxIncluded,
    required this.onOpen,
  });

  final EpisodeNeighbor episode;
  final bool savedOffline;
  final bool acceptsPayments;
  final String? currency;
  final bool taxIncluded;
  final VoidCallback onOpen;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final messages = AppMessages.of(context);
    // What it costs is what it costs again once a free window closes, so the
    // price is shown by whether the body is public right now rather than by
    // the number.
    final String? price;
    CampaignPriceNote? campaign;
    if (episode.isFree) {
      price = messages.commonFree;
    } else if (acceptsPayments &&
        episode.purchaseSurface == EpisodePurchaseSurface.web) {
      price = messages.purchaseSoldOnWeb;
    } else if (currency case final currency?) {
      final open = episode.campaign;
      if (open != null && open.isOpenAt(clock.now())) {
        price = messages.formatOfferedPrice(
          open.price,
          currency,
          taxIncluded: taxIncluded,
        );
        campaign = CampaignPriceNote(
          key: const ValueKey('episode-end-next-campaign'),
          price: episode.price,
          currency: currency,
          endsAt: open.endsAt,
          color: Colors.white70,
        );
      } else {
        price = messages.formatOfferedPrice(
          episode.price,
          currency,
          taxIncluded: taxIncluded,
        );
      }
    } else {
      // A number in no currency is no price.
      price = null;
    }
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        AutospacedText(
          messages.viewerEndUpNext,
          textAlign: TextAlign.center,
          style: theme.textTheme.titleMedium?.copyWith(color: Colors.white70),
        ),
        const SizedBox(height: 12),
        Card(
          color: Colors.white10,
          margin: EdgeInsets.zero,
          child: InkWell(
            key: const ValueKey('episode-end-next'),
            onTap: onOpen,
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      AutospacedText(
                        messages.commonEpisodeNumber(
                          number: episode.orderIndex,
                        ),
                        style: theme.textTheme.labelLarge?.copyWith(
                          color: Colors.white70,
                        ),
                      ),
                      if (price != null) ...[
                        const SizedBox(width: 12),
                        Flexible(
                          child: AutospacedText(
                            price,
                            style: theme.textTheme.labelLarge?.copyWith(
                              color: Colors.white,
                            ),
                          ),
                        ),
                      ],
                      if (savedOffline) ...[
                        const SizedBox(width: 12),
                        Icon(
                          key: const ValueKey('episode-end-next-saved'),
                          Icons.offline_pin_outlined,
                          size: 20,
                          color: Colors.white70,
                          // The mark is the only thing that says this episode
                          // still opens without a network, so it has to reach
                          // a screen reader too.
                          semanticLabel: messages.seriesSavedOffline,
                        ),
                      ],
                    ],
                  ),
                  if (campaign != null) ...[
                    const SizedBox(height: 8),
                    campaign,
                  ],
                  const SizedBox(height: 8),
                  AutospacedText(
                    episode.title,
                    locale: episode.textLocale,
                    style: theme.textTheme.titleLarge?.copyWith(
                      color: Colors.white,
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ],
    );
  }
}

/// The end of the series as it stands: there is nothing published after this
/// episode yet.
class _UpToDate extends StatelessWidget {
  const _UpToDate({required this.seriesTitle});

  final String seriesTitle;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final messages = AppMessages.of(context);
    return Column(
      key: const ValueKey('episode-end-up-to-date'),
      children: [
        AutospacedText(
          messages.viewerEndUpToDateTitle,
          textAlign: TextAlign.center,
          style: theme.textTheme.titleLarge?.copyWith(color: Colors.white),
        ),
        const SizedBox(height: 8),
        AutospacedText(
          messages.viewerEndUpToDateDescription(title: seriesTitle),
          textAlign: TextAlign.center,
          style: theme.textTheme.bodyMedium?.copyWith(color: Colors.white70),
        ),
      ],
    );
  }
}
