/// @docImport 'package:publira/purchase/store_purchaser.dart';
library;

import 'package:flutter/services.dart';
import 'package:in_app_purchase_android/billing_client_wrappers.dart';
import 'package:in_app_purchase_android/in_app_purchase_android.dart';
import 'package:in_app_purchase_platform_interface/in_app_purchase_platform_interface.dart';
import 'package:in_app_purchase_storekit/in_app_purchase_storekit.dart';
import 'package:in_app_purchase_storekit/store_kit_2_wrappers.dart';
import 'package:publira/purchase/purchase_failure.dart';
import 'package:publira/purchase/purchase_repository.dart';
import 'package:publira/purchase/store_transactions.dart';

/// How a subscription through the store's payment sheet ended.
enum StoreSubscriptionOutcome {
  /// The server has recorded the subscription.
  subscribed,

  /// The store took the order but has not settled it, or the server could not
  /// confirm it yet; it is confirmed once it can be.
  pending,

  /// The reader closed the payment sheet without subscribing.
  cancelled,
}

/// What asking the store for the subscriptions it holds found.
enum StoreRestoreOutcome {
  /// A subscription the store holds is the reader's, and the server has it as
  /// the store reports it now.
  restored,

  /// The store holds a subscription the server has recorded for another
  /// account, which keeps it.
  otherAccount,

  /// The store holds no subscription of the tenant's app.
  none,
}

/// The unit a store bills a subscription by.
enum StoreBillingUnit { day, week, month, year }

/// How often a store bills a subscription: every [count] [unit]s.
class StoreBillingPeriod {
  const StoreBillingPeriod(this.unit, this.count);

  final StoreBillingUnit unit;
  final int count;

  @override
  bool operator ==(Object other) =>
      other is StoreBillingPeriod && other.unit == unit && other.count == count;

  @override
  int get hashCode => Object.hash(unit, count);
}

/// A plan as the device's store sells it: the price the store charges in the
/// reader's storefront, formatted by the store, and the period it bills, or
/// `null` where the store did not say.
class StorePlanOffer {
  const StorePlanOffer({
    required this.plan,
    required this.price,
    required this.period,
  });

  final SubscriptionPlan plan;
  final String price;
  final StoreBillingPeriod? period;
}

/// Where the reader changes or cancels a subscription [store] bills: the
/// store's own page of their subscriptions, on Google Play opened on the
/// subscription [productId] names in the app [applicationId] names.
Uri storeSubscriptionsUrl(
  InAppPurchaseStore store, {
  String productId = '',
  String applicationId = '',
}) => switch (store) {
  InAppPurchaseStore.appStore => Uri.https(
    'apps.apple.com',
    '/account/subscriptions',
  ),
  InAppPurchaseStore.googlePlay => Uri.https(
    'play.google.com',
    '/store/account/subscriptions',
    productId.isEmpty || applicationId.isEmpty
        ? null
        : {'sku': productId, 'package': applicationId},
  ),
};

/// Subscribes the reader to a plan with the store's payment sheet, and hands
/// every transaction of a subscription the store reports to the server before
/// finishing it.
///
/// It listens to the same store as [StorePurchaser], which hands the server
/// what an episode or a pack of coins was bought for, and each leaves to the
/// other what [isSubscription] does not answer as its own. A transaction goes
/// to `ConfirmStoreSubscription`, and it is finished only once the server has
/// recorded it — acknowledged on Google Play, never consumed. One the app
/// could not confirm, for any reason a later attempt gets past, is reported
/// as pending, and so is one the store has not reported within
/// [StoreTransactions.unreportedWait] of its sheet closing. It stays with the
/// store, and is confirmed again on sign-in and on resume, as a purchase is,
/// never before the wait the server named.
class StoreSubscriber extends StoreTransactions<StoreSubscriptionOutcome> {
  StoreSubscriber({
    required super.platform,
    required super.store,
    required this.repository,
    required this.applicationId,
    this.now = DateTime.now,
  }) : super(
         pending: StoreSubscriptionOutcome.pending,
         cancelled: StoreSubscriptionOutcome.cancelled,
       );

  final PurchaseRepository repository;

  /// The app's own ID in its store, which Google Play's page of subscriptions
  /// is opened for.
  final Future<String> Function() applicationId;

  /// The clock the wait the server names is counted by, which a test
  /// replaces.
  final DateTime Function() now;

  /// Whether each product the store has answered for is a subscription,
  /// keyed by product ID.
  final _kinds = <String, bool>{};

  /// The time before which the server asked not to be sent each transaction
  /// again, and the refusal that named it, keyed as [unconfirmed] is. Before
  /// it the server would only refuse the transaction the same way, so it is
  /// not sent even for a reader restoring, who is told of that refusal.
  final _waits = <String, ({DateTime until, PurchaseFailure failure})>{};

  /// What each confirmation found while the reader is restoring, and `null`
  /// otherwise.
  _Restore? _restore;

  /// Asks the store for every subscription it holds for this device's store
  /// account — StoreKit's current entitlements, Google Play's purchases — and
  /// confirms each one, recorded already or not, so the server takes in
  /// whatever the store has changed since.
  ///
  /// Throws [PurchaseFailure]: [PurchaseFailureKind.storeUnavailable] when the
  /// device cannot reach the store, and the failure of a subscription found
  /// that the server could not confirm, such as
  /// [PurchaseFailureKind.network].
  Future<StoreRestoreOutcome> restore() async {
    if (!await isAvailable()) {
      throw const PurchaseFailure(PurchaseFailureKind.storeUnavailable);
    }
    final restore = _restore = _Restore();
    try {
      for (final purchase in unconfirmed.values.toList()) {
        await confirm(purchase);
      }
      try {
        await platform.restorePurchases();
      } on Object catch (error) {
        throw PurchaseFailure(
          PurchaseFailureKind.storeUnavailable,
          message: '$error',
        );
      }
      await settled();
    } finally {
      if (identical(_restore, restore)) {
        _restore = null;
      }
    }
    if (restore.restored) {
      return StoreRestoreOutcome.restored;
    }
    if (restore.otherAccount) {
      return StoreRestoreOutcome.otherAccount;
    }
    final failure = restore.failure;
    if (failure != null) {
      throw failure;
    }
    return StoreRestoreOutcome.none;
  }

  /// The page of the store's subscriptions for one [store] bills, opened on
  /// [productId] where the store can be.
  Future<Uri> manageUrl(InAppPurchaseStore store, String productId) async {
    if (store != InAppPurchaseStore.googlePlay || productId.isEmpty) {
      return storeSubscriptionsUrl(store);
    }
    String id;
    try {
      id = await applicationId();
    } on Object {
      id = '';
    }
    return storeSubscriptionsUrl(
      store,
      productId: productId,
      applicationId: id,
    );
  }

  /// Whether [purchase] is a transaction of a subscription, which is the
  /// server's `ConfirmStoreSubscription` to take rather than
  /// `ConfirmStorePurchase`.
  ///
  /// A StoreKit 2 transaction says so itself, by the expiry only a
  /// subscription has. Google Play's does not, so the store is asked what the
  /// product is. Its answer is kept for the product, and a query that answers
  /// nothing for it is asked again next time: Google Play reports a failure
  /// as an empty answer, which says nothing about what the product is. Until
  /// then the transaction is not taken as a subscription.
  Future<bool> isSubscription(PurchaseDetails purchase) async {
    if (purchase case SK2PurchaseDetails(
      sk2Transaction: _?,
      :final expirationDate,
    )) {
      return expirationDate != null;
    }
    final productId = purchase.productID;
    if (productId.isEmpty) {
      return false;
    }
    if (_kinds[productId] case final known?) {
      return known;
    }
    final ProductDetailsResponse response;
    try {
      response = await platform.queryProductDetails({productId});
    } on PlatformException {
      return false;
    }
    for (final product in response.productDetails) {
      if (product.id == productId) {
        return _kinds[productId] = _sellsSubscription(product);
      }
    }
    return false;
  }

  static bool _sellsSubscription(ProductDetails product) => switch (product) {
    AppStoreProduct2Details(:final sk2Product) =>
      sk2Product.type == SK2ProductType.autoRenewable,
    GooglePlayProductDetails(:final productDetails) =>
      productDetails.productType == ProductType.subs,
    _ => false,
  };

  /// What the store sells each of [plans] at, for the plans whose product the
  /// store has, in the order of [plans]. A device that cannot pay is offered
  /// none.
  Future<List<StorePlanOffer>> offers(List<SubscriptionPlan> plans) async {
    final productIds = {
      for (final plan in plans)
        if (plan.productIdIn(store) case final id when id.isNotEmpty) id,
    };
    if (productIds.isEmpty || !await isAvailable()) {
      return const [];
    }
    final ProductDetailsResponse response;
    try {
      response = await platform.queryProductDetails(productIds);
    } on PlatformException {
      return const [];
    }
    final offers = <StorePlanOffer>[];
    for (final plan in plans) {
      final product = _planEntry(
        response.productDetails,
        plan.productIdIn(store),
      );
      if (product == null) {
        continue;
      }
      _kinds[product.id] = true;
      offers.add(
        StorePlanOffer(
          plan: plan,
          price: _recurringPhase(product)?.formattedPrice ?? product.price,
          period: _periodOf(product),
        ),
      );
    }
    return List.unmodifiable(offers);
  }

  /// Opens the payment sheet for the plan [planId] names.
  ///
  /// `StartStoreSubscription` answers with an intent and the subscription the
  /// plan is sold as, and the sheet is opened for that product with the intent
  /// as `appAccountToken` (iOS, StoreKit 2) or `obfuscatedAccountId`
  /// (Android). A subscription the store holds for approval is answered as
  /// pending.
  ///
  /// Throws [PurchaseFailure]: [PurchaseFailureKind.storeUnavailable] when the
  /// device cannot pay, [PurchaseFailureKind.notSold] when the store has no
  /// product for the plan, and whatever [PurchaseRepository] throws.
  Future<StoreSubscriptionOutcome> subscribe(String planId) => exclusively(
    'a subscription is already open',
    () => _subscribeOnce(planId),
  );

  Future<StoreSubscriptionOutcome> _subscribeOnce(String planId) async {
    if (!await isAvailable()) {
      throw const PurchaseFailure(PurchaseFailureKind.storeUnavailable);
    }
    // A subscription the server could not take before is taken now, which may
    // be the plan the reader is about to subscribe to again.
    await reconcile();
    final intent = await repository.startStoreSubscription(planId, store);
    final product = await _product(intent.productId);
    return openSheet(
      intent,
      () => platform.buyNonConsumable(
        purchaseParam: PurchaseParam(
          productDetails: product,
          // `appAccountToken` on iOS, `obfuscatedAccountId` on Android.
          applicationUserName: intent.intentId,
        ),
      ),
    );
  }

  Future<ProductDetails> _product(String productId) async {
    final ProductDetailsResponse response;
    try {
      response = await platform.queryProductDetails({productId});
    } on PlatformException catch (error) {
      throw PurchaseFailure(
        PurchaseFailureKind.storeUnavailable,
        message: error.code,
      );
    }
    final product = _planEntry(response.productDetails, productId);
    if (product == null) {
      throw PurchaseFailure(
        PurchaseFailureKind.notSold,
        message: 'the store has no product $productId',
      );
    }
    _kinds[productId] = true;
    return product;
  }

  /// The entry of [products] the plan [productId] names is sold as.
  ///
  /// Google Play answers one entry per base plan of a subscription and one per
  /// offer on it, and lists only the offers this reader may take. A plan is
  /// billed by its base plan, and an offer the tenant set up on it, such as a
  /// free trial, has to be named in the purchase for Play to apply it, so the
  /// offer whose first phase costs the reader least is taken where there is
  /// one. StoreKit applies an introductory offer by itself and answers one
  /// entry per product.
  static ProductDetails? _planEntry(
    List<ProductDetails> products,
    String productId,
  ) {
    final entries = [
      for (final product in products)
        if (product.id == productId) product,
    ];
    final basePlan =
        entries
            .where((entry) => _offerOf(entry)?.offerId == null)
            .firstOrNull ??
        entries.firstOrNull;
    final base = basePlan == null ? null : _offerOf(basePlan);
    if (base == null) {
      return basePlan;
    }
    ProductDetails chosen = basePlan!;
    var cheapest = _firstPhaseMicros(base);
    for (final entry in entries) {
      final offer = _offerOf(entry);
      if (offer == null ||
          offer.offerId == null ||
          offer.basePlanId != base.basePlanId) {
        continue;
      }
      final micros = _firstPhaseMicros(offer);
      if (micros < cheapest) {
        chosen = entry;
        cheapest = micros;
      }
    }
    return chosen;
  }

  /// The base plan or the offer a Google Play entry stands for, or `null` for
  /// an entry of another store.
  static SubscriptionOfferDetailsWrapper? _offerOf(ProductDetails product) {
    if (product case GooglePlayProductDetails(
      :final productDetails,
      :final subscriptionIndex?,
    )) {
      return productDetails.subscriptionOfferDetails?[subscriptionIndex];
    }
    return null;
  }

  static int _firstPhaseMicros(SubscriptionOfferDetailsWrapper offer) =>
      offer.pricingPhases.firstOrNull?.priceAmountMicros ?? 0;

  /// The phase of a Google Play base plan or offer that repeats, which is
  /// the last: the price and the period the plan bills once a trial or an
  /// introductory price has run out.
  static PricingPhaseWrapper? _recurringPhase(ProductDetails product) =>
      _offerOf(product)?.pricingPhases.lastOrNull;

  static StoreBillingPeriod? _periodOf(ProductDetails product) {
    if (product case AppStoreProduct2Details(:final sk2Product)) {
      final period = sk2Product.subscription?.subscriptionPeriod;
      if (period == null || period.value < 1) {
        return null;
      }
      return StoreBillingPeriod(switch (period.unit) {
        SK2SubscriptionPeriodUnit.day => StoreBillingUnit.day,
        SK2SubscriptionPeriodUnit.week => StoreBillingUnit.week,
        SK2SubscriptionPeriodUnit.month => StoreBillingUnit.month,
        SK2SubscriptionPeriodUnit.year => StoreBillingUnit.year,
      }, period.value);
    }
    final billingPeriod = _recurringPhase(product)?.billingPeriod;
    return billingPeriod == null ? null : parseBillingPeriod(billingPeriod);
  }

  /// Whether [transaction] may be sent now: not before the time the server
  /// named, which a reader restoring is told of rather than skipping.
  @override
  bool isDue(String transaction, {required bool immediately}) {
    if (_waits[transaction] case final wait? when now().isBefore(wait.until)) {
      _restore?.failure ??= wait.failure;
      return false;
    }
    return true;
  }

  /// A transaction of a subscription the server has yet to record. A
  /// subscription the store holds as finished is one the server recorded
  /// already, and the server follows it through the store's notifications
  /// from then on. Google Play reports it on every resume, so it is confirmed
  /// again only when the reader asks to restore.
  @override
  Future<bool> takes(PurchaseDetails purchase, String transaction) async =>
      await isSubscription(purchase) &&
      (purchase.pendingCompletePurchase ||
          _restore != null ||
          unconfirmed.containsKey(transaction));

  @override
  Future<StoreSubscriptionOutcome> sendToServer(
    PurchaseDetails purchase,
    String transaction,
  ) async {
    await repository.confirmStoreSubscription(
      store: store,
      transaction: transaction,
      productId: purchase.productID,
    );
    _waits.remove(transaction);
    _restore?.restored = true;
    return StoreSubscriptionOutcome.subscribed;
  }

  @override
  Future<StoreSubscriptionOutcome> onRefused(
    PurchaseDetails purchase,
    String transaction,
    PurchaseFailure failure,
  ) async {
    _waitFor(transaction, failure);
    switch (failure.kind) {
      case PurchaseFailureKind.otherAccount:
        // The server has it, for its own account, and keeps it there.
        unconfirmed.remove(transaction);
        _restore?.otherAccount = true;
        await finishQuietly(purchase);
        throw failure;
      case PurchaseFailureKind.sessionExpired ||
          PurchaseFailureKind.notSettled ||
          PurchaseFailureKind.network ||
          PurchaseFailureKind.rateLimited ||
          PurchaseFailureKind.serverFault:
        // The store has charged the reader and keeps the transaction, and
        // it is confirmed again later.
        _restore?.failure ??= failure;
        return StoreSubscriptionOutcome.pending;
      case _:
        _restore?.failure ??= failure;
        throw failure;
    }
  }

  /// Holds [transaction] back until the wait [failure] names is over, or not
  /// at all when it names none.
  void _waitFor(String transaction, PurchaseFailure failure) {
    final retryAfter = failure.retryAfter;
    if (retryAfter == null) {
      _waits.remove(transaction);
      return;
    }
    _waits[transaction] = (until: now().add(retryAfter), failure: failure);
  }

  /// Finishes a transaction the server has recorded: acknowledged on Google
  /// Play, which a subscription is never consumed by, and finished on the App
  /// Store. One the store reports finished already is left as it is.
  @override
  Future<void> finish(PurchaseDetails purchase) async {
    if (!purchase.pendingCompletePurchase) {
      return;
    }
    await platform.completePurchase(purchase);
  }
}

/// The period an ISO 8601 duration of Google Play's billing names, such as
/// `P1M`, or `null` for one that is not a whole number of a single unit.
StoreBillingPeriod? parseBillingPeriod(String value) {
  final match = RegExp(r'^P(\d+)([DWMY])$').firstMatch(value.trim());
  if (match == null) {
    return null;
  }
  final count = int.parse(match.group(1)!);
  if (count < 1) {
    return null;
  }
  return StoreBillingPeriod(switch (match.group(2)) {
    'D' => StoreBillingUnit.day,
    'W' => StoreBillingUnit.week,
    'M' => StoreBillingUnit.month,
    _ => StoreBillingUnit.year,
  }, count);
}

class _Restore {
  var restored = false;
  var otherAccount = false;
  PurchaseFailure? failure;
}
