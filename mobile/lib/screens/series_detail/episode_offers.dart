import 'package:publira/l10n/formatting.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/models/episode_detail.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/purchase/purchase_repository.dart';
import 'package:publira/purchase/selling_terms.dart';
import 'package:publira/purchase/store_purchaser.dart';

/// What a reader is offered on each episode of a series, from what they hold
/// of it and the tenant's selling terms.
class EpisodeOffers {
  const EpisodeOffers({required this.holdings, required this.terms});

  /// What the reader holds of the series, or `null` until the API has answered
  /// and for good when it cannot, which offers no purchase rather than one the
  /// reader may not need.
  final SeriesPurchaseState? holdings;

  final SellingTerms terms;

  /// Whether the reader's plan is what opens [episode], which its row says in
  /// place of a price they are not charged.
  bool includedInPlan(EpisodeItem episode) =>
      holdings?.entitlementSources[episode.id] ==
      EpisodeEntitlementSource.subscription;

  /// Whether this reader would buy [episode], since the API has answered that
  /// they cannot open it and the tenant sells it in the app.
  bool buyable(EpisodeItem episode) =>
      terms.acceptsPayments &&
      episode.price > 0 &&
      episode.purchaseSurface != EpisodePurchaseSurface.web &&
      holdings?.access[episode.id] == EpisodeAccess.locked;

  /// The store product that sells [episode] at the price it has at [now].
  static String storeProductFor(EpisodeItem episode, DateTime now) =>
      episodeStoreProductId(
        episode.storeProductId,
        episode.campaignAt(now)?.price ?? episode.price,
      );

  /// The campaign open on [episode] at [now], for a row that quotes its price,
  /// and `null` for any other row. A free window open over a campaign still
  /// opens the episode to everyone, so it wins; a row of an episode the
  /// reader's plan opens, or of one sold on the website alone, names that
  /// instead of a price, and a row with no currency shows none.
  EpisodeCampaign? quotedCampaign(EpisodeItem episode, DateTime now) {
    if (episode.isFreeAt(now) ||
        includedInPlan(episode) ||
        terms.currency == null && !(terms.sellsInStore && buyable(episode)) ||
        terms.acceptsPayments &&
            episode.purchaseSurface == EpisodePurchaseSurface.web) {
      return null;
    }
    return episode.campaignAt(now);
  }

  /// What renting [episode] costs and for how long, for a row the reader
  /// could rent it from at [now], and `null` for any other row. Such a row
  /// offers no purchase of its own: the reader picks one of the two at the
  /// episode, where both are offered side by side.
  String? rentalOffer(AppMessages messages, EpisodeItem episode, DateTime now) {
    if (episode.isFreeAt(now) ||
        !terms.sellsOnWeb ||
        !episode.isRented ||
        !buyable(episode)) {
      return null;
    }
    final period = messages.purchaseRentalPeriod(
      hours: episode.rentalPeriodHours,
    );
    final price = messages.formatPrice(episode.rentalPrice, terms.currency!);
    return terms.taxIncluded
        ? messages.purchaseRentForTaxIncluded(period: period, price: price)
        : messages.purchaseRentFor(period: period, price: price);
  }
}
