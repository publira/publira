import 'package:clock/clock.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/auth/auth_scope.dart';
import 'package:publira/catalog/campaign_price_note.dart';
import 'package:publira/coins/coin_gate_section.dart';
import 'package:publira/coins/coin_shop.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/links/app_link.dart';
import 'package:publira/links/link_scope.dart';
import 'package:publira/models/episode_detail.dart';
import 'package:publira/models/my_purchase.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/navigation/app_tabs.dart';
import 'package:publira/purchase/buy_episode_button.dart';
import 'package:publira/purchase/payment_lock.dart';
import 'package:publira/purchase/promotion_code.dart';
import 'package:publira/purchase/purchase_failure.dart';
import 'package:publira/purchase/purchase_repository.dart';
import 'package:publira/purchase/selling_terms.dart';
import 'package:publira/purchase/store_purchaser.dart';
import 'package:publira/purchase/store_subscriber.dart';
import 'package:publira/router.dart';
import 'package:publira/screens/episode_viewer/episode_gate.dart';
import 'package:publira/typography/autospaced_text.dart';
import 'package:publira/wait_free/wait_free_offer.dart';

/// What stands where the pages would be while the episode is not the
/// reader's: its blurred opening pages, and over them why, the
/// wait-for-free ticket, the purchase, and the plans that open it where the
/// series and the tenant offer them, and the nearest later episode the
/// reader could read instead.
///
/// The plans are offered where a plan the tenant sells opens the episode:
/// on the site in the browser where the tenant sells through its web
/// checkout, and in a sheet of the app where it sells through the store,
/// which lists the plans the store sells. An app on the store route sends
/// nobody to the site for one.
///
/// The tenant's coins are offered on the store route alone, and lead where
/// the reader's coins pay for the episode: the purchase stands beside them
/// in outline then.
class EpisodeLockedGate extends StatelessWidget {
  const EpisodeLockedGate({
    super.key,
    required this.seriesId,
    required this.detail,
    required this.terms,
    required this.waitFree,
    required this.plans,
    required this.coins,
    required this.cancelled,
    required this.promotion,
    required this.lock,
    required this.onPromotionChanged,
    required this.onReload,
    required this.onStorePurchase,
    required this.onOpenEpisode,
    required this.onOpenSitePlans,
    required this.onOpenStorePlans,
  });

  final String seriesId;
  final EpisodeDetail detail;

  /// The tenant's selling terms, which the purchase is offered by.
  final SellingTerms terms;

  /// What the gate says about wait-for-free, or `null` when it says nothing
  /// about it.
  final WaitFreeOffer? waitFree;

  /// The plans the tenant sells that open the episode.
  final List<SubscriptionPlan> plans;

  /// What the gate offers for the tenant's coins, or `null` when it says
  /// nothing about them.
  final CoinGateOffer? coins;

  /// Whether the reader has just come back from a checkout they cancelled.
  final bool cancelled;

  /// What the code the reader entered makes of the sales on the gate, which
  /// the field reports and the purchase buttons read their price from.
  final PromotionCodeState promotion;

  /// Shared by the gate's ways to pay for the episode, so one chosen keeps
  /// the others from starting until it has settled.
  final PaymentLock lock;

  final ValueChanged<PromotionCodeState> onPromotionChanged;

  /// Reads the body again, once something may have opened it or changed what
  /// the gate offers.
  final VoidCallback onReload;

  /// Called once the store has taken a payment the server has yet to confirm.
  final VoidCallback onStorePurchase;

  final ValueChanged<EpisodeNeighbor> onOpenEpisode;

  /// Hands the reader to the plans on the tenant's site.
  final ValueChanged<PublicSite> onOpenSitePlans;

  /// Lists the plans the store sells in a sheet of the app.
  final void Function(StoreSubscriber subscriber, List<SubscriptionPlan> plans)
  onOpenStorePlans;

  PromotionCodeSale get _buySale =>
      PromotionCodeSale.episode(detail.episode.internalId);

  PromotionCodeSale get _rentSale => PromotionCodeSale.episode(
    detail.episode.internalId,
    kind: PurchaseKind.rental,
  );

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    final signedIn = AuthScope.of(context).isSignedIn;
    final waitFree = this.waitFree;
    final now = clock.now();
    final sold =
        terms.acceptsPayments &&
        detail.episode.price > 0 &&
        PurchaseScope.maybeOf(context) != null;
    // The app must not steer the reader to an outside checkout, so it names
    // the website without linking to it.
    final soldOnWeb =
        sold && detail.episode.purchaseSurface == EpisodePurchaseSurface.web;
    final campaign = detail.episode.campaignAt(now);
    final buy = sold && !soldOnWeb
        ? _buyButton(campaign?.price ?? detail.episode.price)
        : null;
    // A rented episode is offered both ways, each naming what it costs, since
    // the choice is between those two prices.
    final rent = buy != null && terms.sellsOnWeb && detail.episode.isRented
        ? _rentButton()
        : null;
    // A ready ticket opens the body for nothing, so the gate leads with it
    // rather than with why the body is closed, which a reader holding the
    // ticket would read as a refusal. A checkout the reader just cancelled is
    // still said first, with the ticket under it.
    final ticketLeads = waitFree is WaitFreeReady && !cancelled;
    // The free episode is a way around this one rather than into it, so it is
    // a link under the actions rather than a third button beside them.
    final nextFree = detail.nextFreeEpisode;
    final afterPreview = detail.previewPages.isNotEmpty;
    return EpisodeGate(
      key: const ValueKey('episode-locked'),
      detail: detail,
      afterPreview: afterPreview,
      badge: buy == null || campaign == null
          ? null
          : CampaignPriceNote(
              key: const ValueKey('episode-campaign'),
              price: detail.episode.price,
              currency: terms.sellsInStore ? null : terms.currency,
              endsAt: campaign.endsAt,
              alignment: WrapAlignment.center,
            ),
      title: ticketLeads
          ? messages.viewerWaitFreeReadyTitle
          : afterPreview
          ? messages.viewerPreviewEndedTitle
          : messages.viewerLockedTitle,
      message: waitFree is WaitFreeReady && ticketLeads
          ? waitFreeReadyMessage(messages, waitFree, now)
          : _reason(messages, signedIn: signedIn, soldOnWeb: soldOnWeb),
      notice: _notice(ticketLeads: ticketLeads),
      actions: [
        // A ready ticket opens the body for nothing, so it comes before the
        // purchase that opens it for a price.
        if (waitFree is WaitFreeReady)
          UseWaitFreeTicketButton(
            episodeInternalId: detail.episode.internalId,
            onOpened: onReload,
            onRefused: onReload,
          ),
        if (buy != null)
          buy
        else if (!signedIn)
          FilledButton(
            onPressed: () => context.pushInTab(AppRoutes.signIn),
            child: AutospacedText(messages.commonSignIn),
          ),
        ?rent,
        if (buy != null && signedIn && terms.acceptsPromotionCodes)
          PromotionCodeField(
            sales: [_buySale, if (rent != null) _rentSale],
            store: terms.sellsInStore,
            state: promotion,
            onChanged: onPromotionChanged,
            lock: lock,
          ),
        ?_plansButton(context),
        GateSeriesButton(seriesId: seriesId),
      ],
      footer: nextFree == null
          ? null
          : TextButton(
              key: const ValueKey('episode-next-free'),
              onPressed: () => onOpenEpisode(nextFree),
              child: AutospacedText(
                messages.viewerNextFreeEpisode(number: nextFree.orderIndex),
                textAlign: TextAlign.center,
              ),
            ),
    );
  }

  /// Why the body is closed, or that the checkout was cancelled.
  String _reason(
    AppMessages messages, {
    required bool signedIn,
    required bool soldOnWeb,
  }) {
    if (cancelled) {
      return messages.purchaseCancelled;
    }
    if (soldOnWeb) {
      return signedIn
          ? messages.viewerLockedSoldOnWeb
          : messages.viewerLockedSoldOnWebSignedOut;
    }
    return signedIn ? messages.viewerLocked : messages.viewerLockedSignedOut;
  }

  /// The purchase at [basePrice], the campaign's where one is open, or at
  /// what the reader's code makes of it.
  Widget _buyButton(int basePrice) {
    final coins = this.coins;
    final quote = promotion.quoteOf(_buySale);
    final storeProductId = terms.sellsInStore
        ? episodeStoreProductId(detail.episode.storeProductId, basePrice)
        : null;
    return BuyEpisodeButton(
      episodeId: detail.episode.id,
      episodeInternalId: detail.episode.internalId,
      price: quote?.price ?? basePrice,
      listPrice: quote?.listPrice,
      storeProductId: storeProductId == null || quote == null
          ? storeProductId
          : episodeStoreProductId(quote.storeProductId, quote.price),
      storeListProductId: quote == null ? '' : storeProductId ?? '',
      promotionCode: promotion.codeFor(_buySale),
      onPromotionCodeRefused: _refusePromotionCode,
      currency: terms.currency,
      taxIncluded: terms.taxIncluded,
      onAlreadyPurchased: onReload,
      onStorePurchase: onStorePurchase,
      outlined: coins is CoinOffer && coins.leads,
      lock: lock,
    );
  }

  Widget _rentButton() {
    final quote = promotion.quoteOf(_rentSale);
    return BuyEpisodeButton(
      episodeId: detail.episode.id,
      episodeInternalId: detail.episode.internalId,
      price: quote?.price ?? detail.episode.rentalPrice,
      listPrice: quote?.listPrice,
      promotionCode: promotion.codeFor(_rentSale),
      onPromotionCodeRefused: _refusePromotionCode,
      rentalPeriodHours: detail.episode.rentalPeriodHours,
      currency: terms.currency!,
      taxIncluded: terms.taxIncluded,
      onAlreadyPurchased: onReload,
      onStorePurchase: onStorePurchase,
      lock: lock,
    );
  }

  /// Puts the buttons back at their prices and says why, for a code that
  /// stopped working between being quoted and being used.
  void _refusePromotionCode(PurchaseFailureKind reason) {
    onPromotionChanged(
      RefusedPromotionCode(code: promotion.code, reason: reason),
    );
  }

  /// What wait-for-free and the tenant's coins say between the message and the
  /// actions, or `null` for neither. A ticket that leads is the message
  /// already.
  Widget? _notice({required bool ticketLeads}) {
    final waitFree = this.waitFree;
    final coins = this.coins;
    final sections = [
      if (waitFree != null && !ticketLeads)
        WaitFreeNotice(offer: waitFree, onRecharged: onReload),
      if (coins != null && CoinGateSection.shows(coins))
        CoinGateSection(
          offer: coins,
          episodeInternalId: detail.episode.internalId,
          rentalPeriodHours: detail.episode.rentalPeriodHours,
          onOpened: onReload,
          onChanged: onReload,
          lock: lock,
        ),
    ];
    return switch (sections) {
      [] => null,
      [final section] => section,
      _ => Column(
        mainAxisSize: MainAxisSize.min,
        spacing: 16,
        children: sections,
      ),
    };
  }

  /// The way to the plans that open the episode, or `null` where this app
  /// offers none.
  Widget? _plansButton(BuildContext context) {
    final purchase = PurchaseScope.maybeOf(context);
    if (!terms.acceptsPayments || purchase == null) {
      return null;
    }
    final VoidCallback onSeePlans;
    if (terms.sellsOnWeb) {
      final site = LinkScope.maybeOf(context)?.site;
      if (plans.isEmpty || site == null) {
        return null;
      }
      onSeePlans = () => onOpenSitePlans(site);
    } else {
      final subscriber = purchase.storeSubscriber;
      if (subscriber == null) {
        return null;
      }
      final storePlans = [
        for (final plan in plans)
          if (plan.productIdIn(subscriber.store).isNotEmpty) plan,
      ];
      if (storePlans.isEmpty) {
        return null;
      }
      onSeePlans = () => onOpenStorePlans(subscriber, storePlans);
    }
    return ListenableBuilder(
      listenable: lock,
      builder: (context, _) => OutlinedButton(
        key: const ValueKey('episode-see-plans'),
        onPressed: lock.held ? null : onSeePlans,
        child: AutospacedText(AppMessages.of(context).purchaseSeePlans),
      ),
    );
  }
}
