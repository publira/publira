import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:in_app_purchase_android/in_app_purchase_android.dart';
import 'package:in_app_purchase_platform_interface/in_app_purchase_platform_interface.dart';
import 'package:in_app_purchase_storekit/in_app_purchase_storekit.dart';
import 'package:publira/purchase/purchase_failure.dart';
import 'package:publira/purchase/purchase_repository.dart';
import 'package:publira/purchase/store_subscriber.dart';
import 'package:publira/purchase/store_transactions.dart';

/// How a purchase through the store's payment sheet ended.
enum StorePurchaseOutcome {
  /// The server has recorded the purchase.
  purchased,

  /// The store took the order but has not settled it, or the server could not
  /// confirm it yet; it is confirmed once it can be.
  pending,

  /// The reader closed the payment sheet without paying.
  cancelled,
}

/// The store this device buys through, or `null` where there is none.
InAppPurchaseStore? deviceInAppPurchaseStore() {
  if (kIsWeb) {
    return null;
  }
  return switch (defaultTargetPlatform) {
    TargetPlatform.iOS => InAppPurchaseStore.appStore,
    TargetPlatform.android => InAppPurchaseStore.googlePlay,
    _ => null,
  };
}

/// Registers the [InAppPurchasePlatform] of the store this device buys
/// through and returns it, or returns `null` where there is none.
///
/// The app depends on the store plugins' implementations rather than on
/// `in_app_purchase`, the package that would otherwise register them: neither
/// declares a `dartPluginClass`, so the generated plugin registrant leaves
/// [InAppPurchasePlatform.instance] unset, and reading it throws.
InAppPurchasePlatform? registerDeviceInAppPurchasePlatform() {
  switch (deviceInAppPurchaseStore()) {
    case InAppPurchaseStore.appStore:
      InAppPurchaseStoreKitPlatform.registerPlatform();
    case InAppPurchaseStore.googlePlay:
      InAppPurchaseAndroidPlatform.registerPlatform();
    case null:
      return null;
  }
  return InAppPurchasePlatform.instance;
}

/// Buys an episode, a pack of the tenant's coins, or a tip to an episode's
/// Authors with the store's payment sheet and hands every transaction the
/// store reports to the server before finishing it.
///
/// The transaction the store reports goes to `ConfirmStorePurchase`, and it
/// is finished only once the server has recorded it — consumed on Google
/// Play, so the same price can be bought again. One the app could not confirm
/// — no session, no network, a store that has not settled, an allowance used
/// up, a fault of the server's — is reported as pending, since the store has
/// charged the reader for it, and so is one the store has not reported within
/// [StoreTransactions.unreportedWait] of its sheet closing. It stays with the
/// store, which reports it again on the next launch, and is confirmed again
/// on sign-in and on resume, spaced out further after each failure and never
/// before the wait the server named. One the server refused for good, such as
/// a transaction bought on an intent another reader of this device opened,
/// stays with the store too, for that reader to confirm, and is not sent
/// again while the same reader is signed in.
///
/// A transaction of a subscription is [StoreSubscriber]'s, which listens to
/// the same store, and is left to it.
class StorePurchaser extends StoreTransactions<StorePurchaseOutcome> {
  StorePurchaser({
    required super.platform,
    required super.store,
    required this.repository,
    required this.readerId,
    this.isSubscription = _buysNoSubscription,
    this.now = DateTime.now,
  }) : super(
         pending: StorePurchaseOutcome.pending,
         cancelled: StorePurchaseOutcome.cancelled,
       );

  final PurchaseRepository repository;

  /// Whether a transaction is of a subscription, which this leaves alone:
  /// [StoreSubscriber.isSubscription] where the app sells plans.
  final Future<bool> Function(PurchaseDetails purchase) isSubscription;

  static Future<bool> _buysNoSubscription(PurchaseDetails _) async => false;

  /// The public ID of the reader who holds the session, empty while nobody
  /// does: whom a transaction is refused for.
  final String Function() readerId;

  /// The clock a retry is spaced out by, which a test replaces.
  final DateTime Function() now;

  /// The wait before a transaction the server could not take is sent again,
  /// doubled after each failure in a row up to [_longestRetryWait]. A resume,
  /// a sign-in, a purchase, and Google Play reporting the transaction again
  /// come within seconds of one another, and every confirmation spends the
  /// reader's allowance for them, so a minute lets them send it once between
  /// them; an hour asks a store or a server that stays down no more than that
  /// often.
  static const _firstRetryWait = Duration(minutes: 1);
  static const _longestRetryWait = Duration(hours: 1);

  /// The reader each transaction the server refused for good was refused
  /// for, keyed as [unconfirmed] is. The server refuses it the same way
  /// every time that reader sends it, so it is sent again only once another
  /// reader is signed in, who may be the one it is for.
  final _refused = <String, String>{};

  /// When each transaction the server could not take yet may be sent again,
  /// the wait that set it, and the time before which the server asked not to
  /// be sent it at all, keyed as [unconfirmed] is. A reader checking again
  /// skips the wait but not that time, before which the server would only
  /// refuse it the same way.
  final _retries =
      <String, ({DateTime at, Duration wait, DateTime? notBefore})>{};

  /// Confirms again every transaction the server has not recorded, and
  /// returns once none is being confirmed any more. A sign-in, a resume, and
  /// a reader checking a pending purchase again call it, because a
  /// transaction the server could not take then is taken only by asking again.
  ///
  /// A transaction the server could not take is sent again once its wait is
  /// over, or at once when [immediately] is set, for a reader who asked to
  /// check again. One it refused for good is sent again only for another
  /// reader.
  @override
  Future<void> reconcile({bool immediately = false}) =>
      confirmAgain(immediately: immediately);

  /// Opens the payment sheet for the episode [episodeInternalId] names.
  ///
  /// `StartStorePurchase` answers with an intent and the product the
  /// episode's price is sold as, and the sheet is opened for that product
  /// with the intent as `appAccountToken` (iOS, StoreKit 2) or
  /// `obfuscatedAccountId` (Android). A purchase the store holds for approval
  /// is shown as being confirmed. [promotionCode] makes the product the one of
  /// the discounted price, and one that takes the whole price off opens no
  /// sheet: the purchase is already recorded.
  ///
  /// Throws [PurchaseFailure]: [PurchaseFailureKind.storeUnavailable] when the
  /// device cannot pay, [PurchaseFailureKind.notSold] when the store has no
  /// product for the episode, and whatever [PurchaseRepository] throws.
  Future<StorePurchaseOutcome> buy(
    String episodeInternalId, {
    String promotionCode = '',
  }) => _buy(
    () => repository.startStorePurchase(
      episodeInternalId,
      store,
      promotionCode: promotionCode,
    ),
  );

  /// Opens the payment sheet for the pack of the tenant's coins [coinPackId]
  /// names, as [buy] does for an episode. The server grants the coins once it
  /// has recorded the transaction, which is when this answers
  /// [StorePurchaseOutcome.purchased].
  Future<StorePurchaseOutcome> buyCoinPack(String coinPackId) =>
      _buy(() => repository.startCoinPackStorePurchase(coinPackId, store));

  /// Opens the payment sheet for a tip of [amount] to the Authors of the
  /// episode [episodeInternalId] names, as [buy] does for the episode itself.
  /// `StartStoreTip` answers the intent and the product the amount is sold as,
  /// `ConfirmStorePurchase` records the tip, and the transaction is consumed
  /// so the same amount can be given again. A tip opens nothing, so nothing
  /// waits on it but the thanks.
  Future<StorePurchaseOutcome> buyTip(
    String episodeInternalId, {
    required int amount,
  }) => _buy(
    () => repository.startStoreTip(
      episodeInternalId,
      amount: amount,
      store: store,
    ),
  );

  /// The price the store sells each of [productIds] at, formatted by the
  /// store for the reader's storefront, keyed by product ID. A product the
  /// store does not have is left out, and so is every one on a device that
  /// cannot pay.
  Future<Map<String, String>> prices(Set<String> productIds) async {
    if (productIds.isEmpty || !await isAvailable()) {
      return const {};
    }
    final ProductDetailsResponse response;
    try {
      response = await platform.queryProductDetails(productIds);
    } on PlatformException {
      return const {};
    }
    return Map.unmodifiable({
      for (final product in response.productDetails)
        if (productIds.contains(product.id)) product.id: product.price,
    });
  }

  Future<StorePurchaseOutcome> _buy(
    Future<StorePurchaseIntent> Function() start,
  ) => exclusively('a purchase is already open', () => _buyOnce(start));

  Future<StorePurchaseOutcome> _buyOnce(
    Future<StorePurchaseIntent> Function() start,
  ) async {
    if (!await isAvailable()) {
      throw const PurchaseFailure(PurchaseFailureKind.storeUnavailable);
    }
    // Both stores refuse a second order of a product they still hold an
    // unfinished transaction of, so one the server can take now is cleared
    // before a new order of the same price.
    await reconcile();
    final intent = await start();
    if (intent.recorded) {
      return StorePurchaseOutcome.purchased;
    }
    final product = await _product(intent.productId);
    return openSheet(
      intent,
      () => platform.buyConsumable(
        purchaseParam: PurchaseParam(
          productDetails: product,
          // `appAccountToken` on iOS, `obfuscatedAccountId` on Android.
          applicationUserName: intent.intentId,
        ),
        // Google Play would consume the purchase before the server has it;
        // StoreKit refuses anything but true and finishes nothing by it.
        autoConsume: store == InAppPurchaseStore.appStore,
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
    for (final product in response.productDetails) {
      if (product.id == productId) {
        return product;
      }
    }
    throw PurchaseFailure(
      PurchaseFailureKind.notSold,
      message: 'the store has no product $productId',
    );
  }

  /// Whether [transaction] is to be sent now: not refused for good for the
  /// reader signed in, past the time the server named, and past its wait
  /// unless [immediately] is set.
  @override
  bool isDue(String transaction, {required bool immediately}) {
    if (_refused[transaction] == readerId()) {
      return false;
    }
    final retry = _retries[transaction];
    if (retry == null) {
      return true;
    }
    final at = immediately ? retry.notBefore : retry.at;
    return at == null || !now().isBefore(at);
  }

  /// Every transaction but a subscription's, which [isSubscription] leaves
  /// to [StoreSubscriber].
  @override
  Future<bool> takes(PurchaseDetails purchase, String transaction) async {
    try {
      return !await isSubscription(purchase);
    } on Object {
      return true;
    }
  }

  @override
  Future<StorePurchaseOutcome> sendToServer(
    PurchaseDetails purchase,
    String transaction,
  ) async {
    // A refusal is for the reader who sent it, who may have signed out by the
    // time it is answered.
    final reader = readerId();
    try {
      await repository.confirmStorePurchase(
        store: store,
        transaction: transaction,
        productId: purchase.productID,
      );
    } on PurchaseFailure catch (failure) {
      if (failure.kind
          case PurchaseFailureKind.otherAccount ||
              PurchaseFailureKind.transactionRefused) {
        _refused[transaction] = reader;
      }
      rethrow;
    }
    _refused.remove(transaction);
    _retries.remove(transaction);
    return StorePurchaseOutcome.purchased;
  }

  /// The store keeps the transaction, and it is confirmed again later.
  @override
  Future<StorePurchaseOutcome> onRefused(
    PurchaseDetails purchase,
    String transaction,
    PurchaseFailure failure,
  ) async {
    switch (failure.kind) {
      case PurchaseFailureKind.otherAccount ||
          PurchaseFailureKind.transactionRefused:
        _retries.remove(transaction);
        throw failure;
      case PurchaseFailureKind.sessionExpired:
        // Signing in sends it again, with no wait left from an earlier
        // failure.
        _retries.remove(transaction);
        return StorePurchaseOutcome.pending;
      case PurchaseFailureKind.notSettled ||
          PurchaseFailureKind.network ||
          PurchaseFailureKind.rateLimited ||
          PurchaseFailureKind.serverFault:
        _spaceOut(transaction, retryAfter: failure.retryAfter);
        return StorePurchaseOutcome.pending;
      case _:
        _spaceOut(transaction, retryAfter: failure.retryAfter);
        throw failure;
    }
  }

  /// Puts off [transaction] by a wait doubled from the last one, and for at
  /// least [retryAfter], the wait the server named, where it named one.
  void _spaceOut(String transaction, {Duration? retryAfter}) {
    final previous = _retries[transaction]?.wait;
    final wait = previous == null
        ? _firstRetryWait
        : previous * 2 < _longestRetryWait
        ? previous * 2
        : _longestRetryWait;
    final sent = now();
    final notBefore = retryAfter == null ? null : sent.add(retryAfter);
    final at = sent.add(wait);
    _retries[transaction] = (
      at: notBefore != null && notBefore.isAfter(at) ? notBefore : at,
      wait: wait,
      notBefore: notBefore,
    );
  }

  /// Finishes a transaction the server has recorded. A Google Play purchase is
  /// consumed rather than acknowledged, so the same price can be bought again
  /// for another episode, and the same pack or tip again.
  @override
  Future<void> finish(PurchaseDetails purchase) async {
    final addition = InAppPurchasePlatformAddition.instance;
    if (addition is InAppPurchaseAndroidPlatformAddition) {
      await addition.consumePurchase(purchase);
      return;
    }
    await platform.completePurchase(purchase);
  }
}
