import 'dart:async';
import 'package:clock/clock.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/catalog/campaign_price_note.dart';
import 'package:publira/catalog/episode_cover.dart';
import 'package:publira/catalog/free_until_badge.dart';
import 'package:publira/l10n/formatting.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/offline/episode_downloader.dart';
import 'package:publira/purchase/buy_episode_button.dart';
import 'package:publira/purchase/purchase_repository.dart';
import 'package:publira/router.dart';
import 'package:publira/screens/series_detail/episode_offers.dart';
import 'package:publira/screens/series_detail/series_wait_free.dart';
import 'package:publira/typography/autospaced_text.dart';
import 'package:publira/typography/autospaced_tooltip.dart';

/// One episode of a series, which opens it: its cover and title, what stands
/// between the reader and reading it, and the ways to buy and to save it.
class SeriesEpisodeRow extends StatelessWidget {
  const SeriesEpisodeRow({
    super.key,
    required this.episode,
    required this.series,
    required this.offers,
    required this.finished,
    required this.waitFreeExcluded,
    required this.saved,
    required this.storePrices,
    required this.downloader,
    required this.onOpen,
    required this.onSave,
  });

  final EpisodeItem episode;
  final SeriesItem series;
  final EpisodeOffers offers;

  /// Whether this reader has finished the episode.
  final bool finished;

  /// Whether the series' wait-for-free rule keeps a ticket off the episode.
  final bool waitFreeExcluded;

  /// Whether this device could open the episode without a network.
  final bool saved;

  /// What the store charges for each of its products the rows sell, or `null`
  /// where the app does not sell through it.
  final Future<Map<String, String>>? storePrices;

  /// What saves the episode, or `null` where this reader is not offered to.
  final EpisodeDownloader? downloader;

  /// Opens the location of the episode in the viewer.
  final ValueChanged<String> onOpen;

  /// Saves the episode with [downloader].
  final ValueChanged<EpisodeDownloader> onSave;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final messages = AppMessages.of(context);
    final terms = offers.terms;
    final downloader = this.downloader;
    final location = AppRoutes.episodeViewerPath(series.id, episode.id);
    // A window that closed since the series was read leaves the row priced
    // again the next time the screen is drawn.
    final now = clock.now();
    final freeUntil = episode.isFreeAt(now) ? episode.freeUntil : null;
    final campaign = offers.quotedCampaign(episode, now);
    final rental = offers.rentalOffer(messages, episode, now);
    final buyable = offers.buyable(episode);
    final price = campaign?.price ?? episode.price;
    final hold = offers.holdOn(episode);
    // The hold stands where the price would, except beside the free window's
    // badge, beside the price a ticket leaves on the row, and for an Author,
    // whose words are long enough there to fold the title over three lines.
    final holdUnderTitle = switch (hold) {
      EpisodeHold.owned => freeUntil != null,
      EpisodeHold.creator || EpisodeHold.ticket => true,
      EpisodeHold.plan || null => false,
    };
    return ListTile(
      contentPadding: EdgeInsets.zero,
      // A finished row steps back, so the episodes still ahead are the ones
      // that stand out.
      textColor: finished ? theme.colorScheme.onSurfaceVariant : null,
      leading: EpisodeCover(
        episodeId: episode.id,
        variants: episode.eyeCatchVariants,
        seriesVariants: series.eyeCatchVariants,
        requestHeaders: series.imageRequestHeaders,
      ),
      title: AutospacedText(episode.title, locale: episode.textLocale),
      // Any subtitle makes the row two lines tall, so a row with nothing to
      // say under its title is given none.
      subtitle:
          freeUntil == null &&
              campaign == null &&
              rental == null &&
              !holdUnderTitle &&
              !waitFreeExcluded &&
              !finished
          ? null
          : _EpisodeSubtitle(
              episodeId: episode.id,
              finished: finished,
              waitFreeExcluded: waitFreeExcluded,
              freeUntil: freeUntil,
              campaign: campaign == null
                  ? null
                  : CampaignPriceNote(
                      key: ValueKey('episode-campaign-${episode.id}'),
                      price: episode.price,
                      currency: terms.sellsInStore && buyable
                          ? null
                          : terms.currency,
                      endsAt: campaign.endsAt,
                    ),
              rental: rental,
              hold: holdUnderTitle ? hold : null,
            ),
      trailing: _EpisodeTrailing(
        // An open window makes the episode free to read, so the row shows
        // until when in its subtitle rather than a price nobody is charged,
        // and a hold that replaces the price leaves none to show.
        price: freeUntil == null && !(hold?.replacesPrice ?? false) ? price : 0,
        currency: terms.currency,
        taxIncluded: terms.taxIncluded,
        soldOnWeb:
            terms.acceptsPayments &&
            episode.purchaseSurface == EpisodePurchaseSurface.web,
        hold: holdUnderTitle || freeUntil != null ? null : hold,
        saved: saved,
        download: downloader == null
            ? null
            : _SaveOfflineButton(
                downloader: downloader,
                seriesId: series.id,
                episode: episode,
                saved: saved,
                onSave: () => onSave(downloader),
              ),
        buy: freeUntil == null && rental == null && buyable
            ? BuyEpisodeButton(
                episodeId: episode.id,
                episodeInternalId: episode.internalId,
                price: price,
                currency: terms.currency,
                taxIncluded: terms.taxIncluded,
                storeProductId: terms.sellsInStore
                    ? EpisodeOffers.storeProductFor(episode, now)
                    : null,
                storePrices: storePrices,
                compact: true,
                signInReturnTo: location,
                onAlreadyPurchased: () => onOpen(location),
                onStorePurchase: () => onOpen(
                  AppRoutes.episodeViewerPath(
                    series.id,
                    episode.id,
                    checkout: CheckoutOutcome.success,
                  ),
                ),
              )
            : null,
      ),
      onTap: () => onOpen(location),
    );
  }
}

/// What already opens an episode to this reader, in words.
class _HoldMark extends StatelessWidget {
  const _HoldMark(this.hold);

  final EpisodeHold hold;

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    final (key, text) = switch (hold) {
      EpisodeHold.owned => ('episode-owned', messages.purchaseOwned),
      EpisodeHold.creator => (
        'episode-creator-access',
        messages.viewerCreatorAccess,
      ),
      EpisodeHold.plan => (
        'episode-included-in-plan',
        messages.purchaseIncludedInPlan,
      ),
      EpisodeHold.ticket => (
        'episode-ticket-access',
        messages.purchaseOpenWithTicket,
      ),
    };
    return AutospacedText(key: ValueKey(key), text);
  }
}

/// The mark on an episode row this reader has finished, in words as well as
/// ink, so a screen reader says it too.
class _FinishedMark extends StatelessWidget {
  const _FinishedMark({required this.episodeId});

  final String episodeId;

  @override
  Widget build(BuildContext context) {
    return Row(
      key: ValueKey('episode-finished-$episodeId'),
      mainAxisSize: MainAxisSize.min,
      children: [
        const Icon(Icons.check_circle_outline, size: 16),
        const SizedBox(width: 4),
        AutospacedText(AppMessages.of(context).seriesEpisodeFinished),
      ],
    );
  }
}

/// What stands under an episode's title: until when a free window keeps it
/// free, or a campaign undercuts its price, what renting it costs, what already
/// opens it to the reader, whether a wait-for-free ticket is kept off it, and
/// whether the reader has finished it.
class _EpisodeSubtitle extends StatelessWidget {
  const _EpisodeSubtitle({
    required this.episodeId,
    required this.finished,
    required this.waitFreeExcluded,
    required this.freeUntil,
    required this.campaign,
    required this.rental,
    required this.hold,
  });

  final String episodeId;
  final bool finished;
  final bool waitFreeExcluded;

  /// The end of the window open on the episode, or `null` when none is.
  final DateTime? freeUntil;

  /// The regular price and the end of the campaign the row quotes, or `null`
  /// when it quotes none.
  final Widget? campaign;

  /// The rental the reader could take, worded, or `null` when there is none.
  final String? rental;

  /// What already opens the episode to the reader, or `null` when the subtitle
  /// is not where the row says it.
  final EpisodeHold? hold;

  @override
  Widget build(BuildContext context) {
    final freeUntil = this.freeUntil;
    return Padding(
      padding: const EdgeInsets.only(top: 4),
      child: Wrap(
        spacing: 8,
        runSpacing: 4,
        crossAxisAlignment: WrapCrossAlignment.center,
        children: [
          if (freeUntil != null)
            FreeUntilBadge(
              key: ValueKey('episode-free-until-$episodeId'),
              freeUntil: freeUntil,
            ),
          ?campaign,
          if (rental case final rental?)
            AutospacedText(key: ValueKey('episode-rental-$episodeId'), rental),
          if (hold case final hold?) _HoldMark(hold),
          if (waitFreeExcluded)
            WaitFreeExcludedBadge(
              key: ValueKey('episode-wait-free-excluded-$episodeId'),
            ),
          if (finished) _FinishedMark(episodeId: episodeId),
        ],
      ),
    );
  }
}

/// Price and offline mark of one episode row.
///
/// The mark is what tells a reader, before they lose their connection, which
/// episodes this device can still open once they have.
class _EpisodeTrailing extends StatelessWidget {
  const _EpisodeTrailing({
    required this.price,
    required this.currency,
    required this.taxIncluded,
    required this.soldOnWeb,
    required this.hold,
    required this.saved,
    required this.download,
    required this.buy,
  });

  final int price;

  /// The currency [price] is shown in, or `null` while the tenant's could not
  /// be read, when the row shows no price.
  final String? currency;

  /// Whether [price] says it includes tax.
  final bool taxIncluded;

  /// Whether the episode is sold on the website alone, which the row says in
  /// place of a price the app cannot take.
  final bool soldOnWeb;

  /// What already opens the episode to the reader, where it stands in place of
  /// a price they are not charged, or `null` when it does not.
  final EpisodeHold? hold;
  final bool saved;

  /// The way to save the episode, which stands in for the mark where there is
  /// one.
  final Widget? download;

  /// The purchase this reader is offered, which names the price itself and so
  /// stands in place of it.
  final Widget? buy;

  @override
  Widget build(BuildContext context) {
    final buy = this.buy;
    final download = this.download;
    final hold = this.hold;
    if (!saved && download == null && hold == null && price <= 0) {
      return const SizedBox.shrink();
    }
    final messages = AppMessages.of(context);
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        if (download != null)
          download
        else if (saved)
          const _SavedOfflineMark(),
        if (hold != null)
          _HoldMark(hold)
        else if (buy != null)
          buy
        else if (price > 0 && soldOnWeb)
          AutospacedText(
            key: const ValueKey('episode-sold-on-web'),
            messages.purchaseSoldOnWeb,
          )
        else if (price > 0 && currency != null)
          AutospacedText(
            messages.formatOfferedPrice(
              price,
              currency!,
              taxIncluded: taxIncluded,
            ),
          ),
      ],
    );
  }
}

/// The mark on an episode this device can open without a network.
class _SavedOfflineMark extends StatelessWidget {
  const _SavedOfflineMark();

  @override
  Widget build(BuildContext context) {
    // The save action's box and icon size, so a row that turns from one into
    // the other keeps its icon where it was.
    return SizedBox.square(
      key: const ValueKey('episode-saved-offline'),
      dimension: kMinInteractiveDimension,
      child: Center(
        child: Icon(
          Icons.offline_pin_outlined,
          // The mark is the only thing that says this episode still opens
          // without a network, so it has to reach a screen reader too.
          semanticLabel: AppMessages.of(context).seriesSavedOffline,
        ),
      ),
    );
  }
}

/// Saves one episode for offline reading, shows how far that has come while
/// it runs, and gives way to the saved mark once it is done.
class _SaveOfflineButton extends StatelessWidget {
  const _SaveOfflineButton({
    required this.downloader,
    required this.seriesId,
    required this.episode,
    required this.saved,
    required this.onSave,
  });

  final EpisodeDownloader downloader;
  final String seriesId;
  final EpisodeItem episode;
  final bool saved;
  final VoidCallback onSave;

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    return ListenableBuilder(
      listenable: downloader,
      builder: (context, _) {
        final progress = downloader.progressOf(seriesId, episode.id);
        // The body is filed before its pages arrive, so a save still running
        // keeps its progress up over the mark.
        if (progress != null) {
          return Padding(
            key: ValueKey('episode-saving-offline-${episode.id}'),
            padding: const EdgeInsets.all(12),
            child: SizedBox.square(
              dimension: 24,
              child: CircularProgressIndicator(
                // Nothing is known until the episode has been read and its
                // pages counted.
                value: progress == 0 ? null : progress,
                strokeWidth: 2,
                semanticsLabel: messages.seriesSavingOffline(
                  title: episode.title,
                ),
              ),
            ),
          );
        }
        if (saved) {
          return const _SavedOfflineMark();
        }
        return AutospacedTooltip(
          message: messages.seriesSaveOfflineAria(title: episode.title),
          child: IconButton(
            key: ValueKey('episode-save-offline-${episode.id}'),
            icon: const Icon(Icons.download_outlined),
            onPressed: onSave,
          ),
        );
      },
    );
  }
}
