import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:publira/auth/auth_scope.dart';
import 'package:publira/l10n/formatting.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/models/my_purchase.dart';
import 'package:publira/navigation/app_tabs.dart';
import 'package:publira/purchase/payment_lock.dart';
import 'package:publira/purchase/payment_provider_choice.dart';
import 'package:publira/purchase/promotion_code.dart';
import 'package:publira/purchase/purchase_failure.dart';
import 'package:publira/purchase/purchase_repository.dart';
import 'package:publira/purchase/store_purchaser.dart';
import 'package:publira/router.dart';
import 'package:publira/typography/autospaced_text.dart';
import 'package:publira/typography/autospaced_tooltip.dart';

/// The widest a row's button gets. A row is a `ListTile`, which refuses a
/// trailing widget that leaves its title no room, so a long label such as one
/// saying the price includes tax wraps instead, on any phone and text size.
const _compactMaxWidth = 144.0;

/// "Buy for [price]": buys one episode the way the tenant's app sells it — the web
/// checkout handed to the system browser, or the store's payment sheet.
///
/// Given [rentalPeriodHours], it is "Rent for [rentalPeriodHours] ([price])"
/// instead, and rents the episode through the web checkout. The store sells
/// the permanent copy alone, so a rental is offered on the external-checkout
/// route only.
///
/// Where the tenant sells through more than one payment provider on the web,
/// the reader chooses one in [choosePaymentProvider]'s sheet first.
///
/// A guest is sent to sign in first, because a purchase is bought by an
/// account. The return from the browser is a link the app routes, not
/// something this button waits for; the payment sheet is.
class BuyEpisodeButton extends StatefulWidget {
  const BuyEpisodeButton({
    super.key,
    required this.episodeId,
    required this.episodeInternalId,
    required this.price,
    required this.currency,
    required this.onAlreadyPurchased,
    required this.onStorePurchase,
    this.taxIncluded = false,
    this.listPrice,
    this.storeProductId,
    this.storeListProductId = '',
    this.storePrices,
    this.promotionCode = '',
    this.onPromotionCodeRefused,
    this.rentalPeriodHours,
    this.signInReturnTo,
    this.compact = false,
    this.outlined = false,
    this.lock,
  });

  final String episodeId;

  /// Internal id of [episodeId], which the purchase requests take.
  final String episodeInternalId;

  /// The web checkout quote. A zero price with a promotion code also marks a
  /// store purchase that the server records without opening a payment sheet.
  final int price;

  /// The tenant's currency, required on the web checkout route.
  final String? currency;

  /// The reader already holds the episode, so there was nothing to pay for,
  /// and they are shown it instead.
  final VoidCallback onAlreadyPurchased;

  /// The store took the payment, or holds it for approval: the episode is
  /// opened the way a checkout the browser hands back opens it.
  final VoidCallback onStorePurchase;

  /// Whether the tenant states a tax rate, so the price says it includes tax.
  final bool taxIncluded;

  /// The price [promotionCode] was taken off, which the button strikes
  /// through beside [price]. `null` without a code.
  final int? listPrice;

  /// The product this button buys in the store. Empty when there is no
  /// product to quote and null on the web checkout route.
  final String? storeProductId;

  /// The product before a promotion code, for the crossed-out store price.
  final String storeListProductId;

  /// A lookup shared by the rows of a series. The viewer looks up its own
  /// products because entering a code can change them.
  final Future<Map<String, String>>? storePrices;

  /// The code the purchase is started with, empty without one. The screen that
  /// owns the field hands it over with the [price] it quoted.
  final String promotionCode;

  /// The purchase was refused for [promotionCode], which has stopped working
  /// since it was quoted, for this `PurchaseFailureKind`.
  final ValueChanged<PurchaseFailureKind>? onPromotionCodeRefused;

  /// How long the rental opens the episode, set on a button that rents it
  /// rather than buys it.
  final int? rentalPeriodHours;

  /// Where a guest lands once signed in. `null` goes back to the screen that
  /// sent them, which is right when that screen is the episode itself.
  final String? signInReturnTo;

  /// A row's size rather than a screen's. A row offers no rental, so a button
  /// that rents is always a screen's.
  final bool compact;

  /// Whether another way in leads, such as coins that pay for the episode,
  /// so the purchase stands beside it in outline.
  final bool outlined;

  /// Shared with the other ways the screen offers to pay for the episode, so
  /// only one of them runs at a time.
  final PaymentLock? lock;

  @override
  State<BuyEpisodeButton> createState() => _BuyEpisodeButtonState();
}

class _BuyEpisodeButtonState extends State<BuyEpisodeButton> {
  var _starting = false;
  StorePurchaser? _purchaser;
  Future<Map<String, String>>? _storePrices;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final purchaser = PurchaseScope.maybeOf(context)?.storePurchaser;
    if (!identical(purchaser, _purchaser)) {
      _purchaser = purchaser;
      _readStorePrices();
    }
  }

  @override
  void didUpdateWidget(BuyEpisodeButton oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.storeProductId != widget.storeProductId ||
        oldWidget.storeListProductId != widget.storeListProductId ||
        oldWidget.storePrices != widget.storePrices) {
      _readStorePrices();
    }
  }

  void _readStorePrices() {
    final product = widget.storeProductId;
    final listProduct = widget.storeListProductId;
    _storePrices =
        widget.storePrices ??
        (product == null
            ? null
            : _purchaser?.prices({
                if (product.isNotEmpty) product,
                if (listProduct.isNotEmpty) listProduct,
              }));
  }

  Future<void> _buy() async {
    final purchase = PurchaseScope.maybeOf(context);
    final offer = widget;
    if (purchase == null || _starting) {
      return;
    }
    if (!AuthScope.of(context).isSignedIn) {
      _signIn();
      return;
    }
    final messenger = ScaffoldMessenger.of(context);
    final messages = AppMessages.of(context);
    final locale = Localizations.localeOf(context).toLanguageTag();
    final lock = offer.lock;
    if (lock != null && !lock.acquire()) {
      return;
    }
    setState(() {
      _starting = true;
    });
    try {
      final repository = purchase.repository!;
      final kind = offer.rentalPeriodHours == null
          ? PurchaseKind.purchase
          : PurchaseKind.rental;
      final store =
          await repository.appPurchaseRoute() == AppPurchaseRoute.store;
      if (store != (offer.storeProductId != null)) {
        throw const PurchaseFailure(PurchaseFailureKind.notSold);
      }
      if (store) {
        final purchaser = purchase.storePurchaser;
        if (purchaser == null) {
          throw const PurchaseFailure(PurchaseFailureKind.storeUnavailable);
        }
        final outcome = await purchaser.buy(
          offer.episodeInternalId,
          promotionCode: offer.promotionCode,
          quotedProductId: offer.storeProductId,
        );
        if (mounted && outcome != StorePurchaseOutcome.cancelled) {
          widget.onStorePurchase();
        }
        return;
      }
      if (!mounted) {
        return;
      }
      final provider = await choosePaymentProvider(
        context,
        repository: repository,
        choice: purchase.paymentProviderChoice,
      );
      if (provider == null) {
        return;
      }
      final url = await repository.startEpisodeCheckout(
        offer.episodeInternalId,
        locale: locale,
        kind: kind,
        promotionCode: offer.promotionCode,
        provider: provider,
      );
      final opened = await purchase.launcher!.open(url);
      if (!opened) {
        messenger.showSnackBar(
          SnackBar(content: AutospacedText(messages.purchaseStartFailed)),
        );
      }
    } on PurchaseFailure catch (failure) {
      if (!mounted) {
        return;
      }
      switch (failure.kind) {
        case PurchaseFailureKind.alreadyPurchased:
          widget.onAlreadyPurchased();
        case _ when failure.storeCompleted:
          messenger.showSnackBar(
            SnackBar(
              content: AutospacedText(messages.purchasePaymentNotApplied),
            ),
          );
        case PurchaseFailureKind.sessionExpired:
          // The app has signed the reader out and offers the way back in.
          break;
        case PurchaseFailureKind.network:
          messenger.showSnackBar(
            SnackBar(content: AutospacedText(messages.errorsRpcUnavailable)),
          );
        case PurchaseFailureKind.rateLimited:
          messenger.showSnackBar(
            SnackBar(content: AutospacedText(messages.errorsRpcRateLimited)),
          );
        case PurchaseFailureKind.storeUnavailable:
          messenger.showSnackBar(
            SnackBar(
              content: AutospacedText(messages.purchaseErrorsStoreUnavailable),
            ),
          );
        case PurchaseFailureKind.notSold:
          messenger.showSnackBar(
            SnackBar(
              content: AutospacedText(messages.purchaseErrorsNotSoldInApp),
            ),
          );
        case PurchaseFailureKind.promotionCodeInvalid ||
            PurchaseFailureKind.promotionCodeExpired ||
            PurchaseFailureKind.promotionCodeExhausted ||
            PurchaseFailureKind.promotionCodeAlreadyRedeemed ||
            PurchaseFailureKind.promotionCodeNotApplicable ||
            PurchaseFailureKind.promotionCodeNotInApp:
          widget.onPromotionCodeRefused?.call(failure.kind);
        case PurchaseFailureKind.gone ||
            PurchaseFailureKind.notSettled ||
            PurchaseFailureKind.otherAccount ||
            PurchaseFailureKind.transactionRefused ||
            PurchaseFailureKind.serverFault ||
            PurchaseFailureKind.unexpected:
          messenger.showSnackBar(
            SnackBar(content: AutospacedText(messages.purchaseStartFailed)),
          );
      }
    } finally {
      lock?.release();
      if (mounted) {
        setState(() {
          _starting = false;
        });
      }
    }
  }

  void _signIn() {
    unawaited(
      context.pushInTab(AppRoutes.signInPath(returnTo: widget.signInReturnTo)),
    );
  }

  @override
  Widget build(BuildContext context) {
    final lock = widget.lock;
    if (lock == null) {
      return _button(context);
    }
    return ListenableBuilder(
      listenable: lock,
      builder: (context, _) => _button(context),
    );
  }

  Widget _button(BuildContext context) {
    if (widget.storeProductId != null) {
      return FutureBuilder<Map<String, String>>(
        future: widget.storePrices ?? _storePrices,
        builder: (context, snapshot) => _storeButton(context, snapshot),
      );
    }
    return _webButton(context);
  }

  Widget _storeButton(
    BuildContext context,
    AsyncSnapshot<Map<String, String>> prices,
  ) {
    final messages = AppMessages.of(context);
    final free = widget.price == 0 && widget.promotionCode.isNotEmpty;
    final loading = prices.connectionState == ConnectionState.waiting;
    final price = loading ? null : prices.data?[widget.storeProductId];
    if (!free && price == null) {
      final message = messages.purchaseErrorsNotSoldInApp;
      return _renderButton(
        enabled: false,
        label: loading
            ? const SizedBox.square(
                dimension: 16,
                child: CircularProgressIndicator(strokeWidth: 2),
              )
            : widget.compact
            ? AutospacedTooltip(
                message: message,
                child: const Icon(Icons.block),
              )
            : AutospacedText(message, textAlign: TextAlign.center),
      );
    }
    return _renderButton(
      label: _priceLabel(
        free ? messages.commonFree : messages.purchaseBuy(price: price!),
        loading ? null : prices.data?[widget.storeListProductId],
      ),
    );
  }

  Widget _webButton(BuildContext context) {
    final messages = AppMessages.of(context);
    final currency = widget.currency!;
    final price = messages.formatPrice(widget.price, currency);
    final rentalPeriodHours = widget.rentalPeriodHours;
    final text = switch ((rentalPeriodHours, widget.taxIncluded)) {
      (null, false) => messages.purchaseBuy(price: price),
      (null, true) => messages.purchaseBuyTaxIncluded(price: price),
      (final hours?, false) => messages.purchaseRentFor(
        period: messages.purchaseRentalPeriod(hours: hours),
        price: price,
      ),
      (final hours?, true) => messages.purchaseRentForTaxIncluded(
        period: messages.purchaseRentalPeriod(hours: hours),
        price: price,
      ),
    };
    final listPrice = widget.listPrice;
    return _renderButton(
      label: _priceLabel(
        text,
        listPrice == null ? null : messages.formatPrice(listPrice, currency),
      ),
    );
  }

  Widget _priceLabel(String text, String? listPrice) => listPrice == null
      ? AutospacedText(text, textAlign: TextAlign.center)
      : DiscountedButtonLabel(label: text, listPrice: listPrice);

  Widget _renderButton({required Widget label, bool enabled = true}) {
    final rentalPeriodHours = widget.rentalPeriodHours;
    final key = ValueKey(
      rentalPeriodHours == null
          ? 'episode-buy-${widget.episodeId}'
          : 'episode-rent-${widget.episodeId}',
    );
    final onPressed = !enabled || _starting || (widget.lock?.held ?? false)
        ? null
        : () => unawaited(_buy());
    // The rental is the alternative to the permanent copy, so it stands
    // beside it in outline, as the permanent copy does beside a way in that
    // leads.
    if (rentalPeriodHours != null || widget.outlined) {
      return OutlinedButton(key: key, onPressed: onPressed, child: label);
    }
    if (widget.compact) {
      return ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: _compactMaxWidth),
        child: FilledButton.tonal(
          key: key,
          style: FilledButton.styleFrom(visualDensity: VisualDensity.compact),
          onPressed: onPressed,
          child: label,
        ),
      );
    }
    return FilledButton(key: key, onPressed: onPressed, child: label);
  }
}
