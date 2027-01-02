import 'dart:async';

import 'package:clock/clock.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/catalog/campaign_price_note.dart';
import 'package:publira/catalog/episode_finished_mark.dart';
import 'package:publira/catalog/free_until_badge.dart';
import 'package:publira/catalog/window_end_timer.dart';
import 'package:publira/l10n/formatting.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/models/episode_detail.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/purchase/purchase_repository.dart';
import 'package:publira/purchase/selling_terms.dart';
import 'package:publira/purchase/store_purchaser.dart';
import 'package:publira/typography/autospaced_text.dart';

/// An episode of a list drawn from many series, and what the reader may do
/// with its body.
typedef EpisodeStanding = ({EpisodeItem episode, EpisodeAccess access});

/// The product that sells [episode] at the price it has at [now], or `null`
/// while the answer names none: the product of a campaign that has ended since
/// is not the one that sells the episode now.
String? _storeProductFor(EpisodeItem episode, DateTime now) {
  final campaign = episode.campaignAt(now);
  if (campaign == null &&
      episode.campaign != null &&
      episode.storeProductId.isNotEmpty) {
    return null;
  }
  return episodeStoreProductId(
    episode.storeProductId,
    campaign?.price ?? episode.price,
  );
}

/// What the [EpisodeRowMarks] under it quote prices by: the tenant's selling
/// terms, and what the store charges where the app sells through it.
///
/// It also draws the marks again once the soonest free window or campaign
/// among [episodes] closes, without which a list left open would keep saying
/// an episode is free or cheaper than it is.
class EpisodeRowPricing extends StatefulWidget {
  const EpisodeRowPricing({
    super.key,
    required this.episodes,
    required this.onWindowEnd,
    required this.child,
  });

  /// Every episode the list has read.
  final List<EpisodeStanding> episodes;

  /// Reads the list again once a window or a campaign has closed, since what
  /// the reader may do with the episode then is the API's to say.
  final VoidCallback onWindowEnd;

  final Widget child;

  @override
  State<EpisodeRowPricing> createState() => _EpisodeRowPricingState();
}

class _EpisodeRowPricingState extends State<EpisodeRowPricing> {
  PurchaseScope? _purchase;
  var _terms = SellingTerms.none;

  /// What the store charges, in its own words, keyed by product id.
  Map<String, String> _storePrices = const {};

  /// Counts the reads started, so that only the latest one's answer is shown.
  var _reads = 0;

  Timer? _windowEnd;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _purchase = PurchaseScope.maybeOf(context);
    _scheduleWindowEnd();
    unawaited(_readPrices());
  }

  @override
  void didUpdateWidget(covariant EpisodeRowPricing oldWidget) {
    super.didUpdateWidget(oldWidget);
    _scheduleWindowEnd();
    unawaited(_readPrices());
  }

  @override
  void dispose() {
    _windowEnd?.cancel();
    super.dispose();
  }

  Future<void> _readPrices() async {
    final read = ++_reads;
    final purchase = _purchase;
    final repository = purchase?.repository;
    if (purchase == null || repository == null) {
      _terms = SellingTerms.none;
      return;
    }
    final terms = await readSellingTerms(repository);
    if (!mounted || read != _reads) {
      return;
    }
    setState(() {
      _terms = terms;
    });
    final purchaser = purchase.storePurchaser;
    if (!terms.acceptsPayments || !terms.sellsInStore || purchaser == null) {
      return;
    }
    final now = clock.now();
    final unread = {
      for (final (:episode, :access) in widget.episodes)
        if (access == EpisodeAccess.locked &&
            episode.price > 0 &&
            episode.purchaseSurface != EpisodePurchaseSurface.web)
          ?_storeProductFor(episode, now),
    }.difference(_storePrices.keys.toSet());
    if (unread.isEmpty) {
      return;
    }
    final prices = await purchaser.prices(unread);
    if (!mounted || read != _reads) {
      return;
    }
    setState(() {
      _storePrices = {..._storePrices, ...prices};
    });
  }

  void _scheduleWindowEnd() {
    _windowEnd?.cancel();
    final end = soonestWindowEnd([
      for (final (:episode, :access) in widget.episodes)
        if (access == EpisodeAccess.free || access == EpisodeAccess.locked)
          episode,
    ], clock.now());
    _windowEnd = end == null
        ? null
        : windowEndTimer(
            end: end,
            onStep: () {
              if (mounted) {
                _scheduleWindowEnd();
              }
            },
            onEnd: () {
              if (mounted) {
                setState(_scheduleWindowEnd);
                widget.onWindowEnd();
              }
            },
          );
  }

  @override
  Widget build(BuildContext context) => _PricingScope(
    terms: _terms,
    storePrices: _storePrices,
    child: widget.child,
  );
}

class _PricingScope extends InheritedWidget {
  const _PricingScope({
    required this.terms,
    required this.storePrices,
    required super.child,
  });

  final SellingTerms terms;
  final Map<String, String> storePrices;

  static _PricingScope of(BuildContext context) =>
      context.dependOnInheritedWidgetOfExactType<_PricingScope>()!;

  /// The clock decides the marks as well, and the end of a window rebuilds
  /// this with the same terms and prices.
  @override
  bool updateShouldNotify(_PricingScope oldWidget) => true;
}

/// What a row of a list drawn from many series says of its episode before the
/// reader opens it: that the body is free, what it costs a reader who cannot
/// open it, and that they have finished it.
///
/// It quotes nothing to a reader who can open the episode, nor to one whose
/// age is what holds it back, which paying does not settle, nor where the API
/// does not say what the reader may do. It stands under an
/// [EpisodeRowPricing].
class EpisodeRowMarks extends StatelessWidget {
  const EpisodeRowMarks({
    super.key,
    required this.episode,
    required this.access,
    this.finished = false,
  });

  final EpisodeItem episode;
  final EpisodeAccess access;

  /// Whether this reader has finished the episode.
  final bool finished;

  @override
  Widget build(BuildContext context) {
    final now = clock.now();
    final marks = [
      ...switch (access) {
        EpisodeAccess.free => _free(context, now),
        EpisodeAccess.locked => _price(context, now),
        EpisodeAccess.entitled ||
        EpisodeAccess.ageRestricted ||
        EpisodeAccess.unknown => const <Widget>[],
      },
      if (finished)
        EpisodeFinishedMark(key: ValueKey('episode-finished-${episode.id}')),
    ];
    if (marks.isEmpty) {
      return const SizedBox.shrink();
    }
    return Padding(
      padding: const EdgeInsets.only(top: 4),
      child: Wrap(
        spacing: 8,
        runSpacing: 4,
        crossAxisAlignment: WrapCrossAlignment.center,
        children: marks,
      ),
    );
  }

  List<Widget> _free(BuildContext context, DateTime now) {
    final freeUntil = episode.freeUntil;
    if (freeUntil != null && episode.isFreeAt(now)) {
      return [
        FreeUntilBadge(
          key: ValueKey('episode-free-until-${episode.id}'),
          freeUntil: freeUntil,
        ),
      ];
    }
    // A window that closed since the list was read leaves a priced episode
    // free no longer, and what the reader may do with it unsaid.
    if (freeUntil != null && episode.price > 0) {
      return const [];
    }
    return [
      AutospacedText(
        key: ValueKey('episode-free-${episode.id}'),
        AppMessages.of(context).commonFree,
      ),
    ];
  }

  List<Widget> _price(BuildContext context, DateTime now) {
    if (episode.price <= 0) {
      return const [];
    }
    final messages = AppMessages.of(context);
    final _PricingScope(:terms, :storePrices) = _PricingScope.of(context);
    if (terms.acceptsPayments &&
        episode.purchaseSurface == EpisodePurchaseSurface.web) {
      return [
        AutospacedText(
          key: ValueKey('episode-sold-on-web-${episode.id}'),
          messages.purchaseSoldOnWeb,
        ),
      ];
    }
    final campaign = episode.campaignAt(now);
    final inStore = terms.acceptsPayments && terms.sellsInStore;
    final currency = terms.currency;
    final String? price;
    if (inStore) {
      price = storePrices[_storeProductFor(episode, now)];
    } else if (currency != null) {
      price = messages.formatOfferedPrice(
        campaign?.price ?? episode.price,
        currency,
        taxIncluded: terms.taxIncluded,
      );
    } else {
      price = null;
    }
    if (price == null) {
      return const [];
    }
    return [
      AutospacedText(key: ValueKey('episode-price-${episode.id}'), price),
      if (campaign != null)
        CampaignPriceNote(
          key: ValueKey('episode-campaign-${episode.id}'),
          price: episode.price,
          currency: inStore ? null : currency,
          endsAt: campaign.endsAt,
        ),
    ];
  }
}
