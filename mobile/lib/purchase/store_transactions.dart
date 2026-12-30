/// @docImport 'package:publira/purchase/store_purchaser.dart';
/// @docImport 'package:publira/purchase/store_subscriber.dart';
library;

import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:in_app_purchase_android/in_app_purchase_android.dart';
import 'package:in_app_purchase_platform_interface/in_app_purchase_platform_interface.dart';
import 'package:in_app_purchase_storekit/in_app_purchase_storekit.dart';
import 'package:publira/purchase/purchase_failure.dart';
import 'package:publira/purchase/purchase_repository.dart';

/// What [StorePurchaser] and [StoreSubscriber] share: listening to what the
/// store reports, sending each transaction to the server once at a time and
/// again until the server has recorded it, spacing out those sends after a
/// failure and keeping back one the server refused for good, and the one
/// order open on the store's payment sheet, answered with an outcome of type
/// [O].
///
/// The two differ in which transactions they take, in the server's
/// confirmation and what its failures mean, in when a transaction held back
/// is sent anyway, and in how a recorded transaction is finished with the
/// store, which [takes], [sendToServer], [onRefused], [isDue], and [finish]
/// answer.
abstract class StoreTransactions<O extends Object> {
  StoreTransactions({
    required this.platform,
    required this.store,
    required this.readerId,
    required this._pending,
    required this._cancelled,
    this.now = DateTime.now,
  });

  final InAppPurchasePlatform platform;
  final InAppPurchaseStore store;

  /// The public ID of the reader who holds the session, empty while nobody
  /// does: whom a transaction is refused for.
  final String Function() readerId;

  /// The clock a retry is spaced out by, and the wait the server names is
  /// counted by, which a test replaces.
  final DateTime Function() now;

  /// The outcome of an order the store took but has not settled, or one the
  /// server could not confirm yet.
  final O _pending;

  /// The outcome of an order the reader closed the sheet on.
  final O _cancelled;

  /// How long an order waits for the store to report it once its sheet has
  /// closed, before it is answered as pending and the next order can open.
  ///
  /// Both stores report an order as its sheet closes, so this is room for a
  /// slow device or store, not a wait a reader is expected to sit through. It
  /// counts only while the app is in front of the reader: Google Play's call
  /// returns as soon as its sheet opens, and the reader may spend minutes in
  /// the sheet, which keeps the app from the front until it closes. A
  /// transaction the store reports later is still confirmed, as one asked for
  /// on the next resume is, and a screen hears of it through [recorded].
  static const unreportedWait = Duration(seconds: 30);

  /// The wait before a transaction the server could not take is sent again,
  /// doubled after each failure in a row up to [_longestRetryWait]. A resume,
  /// a sign-in, an order, and Google Play reporting the transaction again come
  /// within seconds of one another, and every confirmation spends the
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
  /// keyed as [unconfirmed] is.
  final _retries = <String, StoreRetry>{};

  StreamSubscription<List<PurchaseDetails>>? _subscription;

  final _recorded = StreamController<String>.broadcast();

  /// The product ID of each transaction as the server records it, whenever
  /// that is: one held pending, or one the server could not take at first, is
  /// recorded on a later resume or sign-in, long after the screen that sold
  /// it was told it is pending. A screen showing what it bought, such as a
  /// balance of coins or a plan, reads it again on hearing of one.
  Stream<String> get recorded => _recorded.stream;

  /// Transactions the server has not recorded yet, keyed by what is sent to
  /// it, and the confirmation of each one under way, so a transaction
  /// reported twice is confirmed once.
  @protected
  final unconfirmed = <String, PurchaseDetails>{};
  final _confirming = <String, Future<void>>{};

  _OpenOrder<O>? _open;

  /// Whether an order is between its tap and its outcome. It is taken before
  /// the first wait, so a second tap while the store is still being asked is
  /// refused rather than opening a second order over the first.
  var _ordering = false;

  /// Starts listening to what the store reports. On iOS that is where the
  /// transactions an earlier run left unfinished arrive; Google Play reports
  /// them only when asked, so they are asked for here.
  Future<void> start() async {
    _subscription ??= platform.purchaseStream.listen(
      _onPurchases,
      onError: (Object _) {},
    );
    await askForUnfinished();
  }

  /// Confirms again every transaction the server has not recorded, and
  /// returns once none is being confirmed any more. A sign-in and a resume
  /// call it, because a transaction the server could not take then is taken
  /// only by asking again.
  Future<void> reconcile() => confirmAgain();

  Future<void> dispose() async {
    await _subscription?.cancel();
    _subscription = null;
    await _recorded.close();
  }

  /// Confirms again every transaction the server has not recorded, passing
  /// [immediately] to [isDue], asks the store for what it holds unfinished,
  /// and returns once none is being confirmed any more.
  @protected
  Future<void> confirmAgain({bool immediately = false}) async {
    for (final purchase in unconfirmed.values.toList()) {
      await confirm(purchase, immediately: immediately);
    }
    await askForUnfinished();
    await settled();
  }

  @protected
  Future<void> askForUnfinished() async {
    if (store != InAppPurchaseStore.googlePlay) {
      return;
    }
    try {
      await platform.restorePurchases();
    } on Object {
      // A device with no Play services has nothing to report.
    }
  }

  /// Returns once what the store reported has been confirmed. What Google Play
  /// and StoreKit report arrives on the stream after the call that asked for
  /// it has returned.
  @protected
  Future<void> settled() async {
    await Future<void>.delayed(Duration.zero);
    await Future.wait(_confirming.values.toList());
  }

  @protected
  Future<bool> isAvailable() async {
    try {
      return await platform.isAvailable();
    } on PlatformException {
      return false;
    }
  }

  /// Runs [order] unless another order is between its tap and its outcome,
  /// and refuses it with [refusal] if one is.
  @protected
  Future<O> exclusively(String refusal, Future<O> Function() order) async {
    if (_ordering) {
      throw PurchaseFailure(PurchaseFailureKind.unexpected, message: refusal);
    }
    _ordering = true;
    try {
      return await order();
    } finally {
      _ordering = false;
    }
  }

  /// Opens the store's payment sheet with [launch] for the order [intent]
  /// names, and answers what the store reports for it, or [_pending] once it
  /// has reported nothing for [unreportedWait].
  ///
  /// Throws [PurchaseFailure] when the sheet does not open, and the failure
  /// the order ended in, which is [PurchaseFailure.storeCompleted] when
  /// the server refused the store's transaction.
  @protected
  Future<O> openSheet(
    StorePurchaseIntent intent,
    Future<bool> Function() launch,
  ) async {
    final open = _OpenOrder<O>(intent);
    _open = open;
    try {
      if (!await launch()) {
        throw const PurchaseFailure(
          PurchaseFailureKind.unexpected,
          message: 'the payment sheet did not open',
        );
      }
      return await _outcomeOf(open);
    } on PlatformException catch (error) {
      throw PurchaseFailure(
        PurchaseFailureKind.unexpected,
        message: error.code,
      );
    } finally {
      if (identical(_open, open)) {
        _open = null;
      }
    }
  }

  /// What the store reports for [open], or [_pending] once the app has been
  /// in front of the reader for [unreportedWait] with no word of it. The wait
  /// starts again each time the app comes back to the front.
  Future<O> _outcomeOf(_OpenOrder<O> open) async {
    Timer? wait;
    void startWaiting() {
      wait?.cancel();
      wait = Timer(unreportedWait, () => unawaited(_giveUp(open)));
    }

    final lifecycle = AppLifecycleListener(
      onStateChange: (state) {
        if (state == AppLifecycleState.resumed) {
          startWaiting();
        } else {
          wait?.cancel();
        }
      },
    );
    // The platform has not said where the app is before its first frame,
    // which is no earlier than a reader can tap anything.
    if (WidgetsBinding.instance.lifecycleState
        case null || AppLifecycleState.resumed) {
      startWaiting();
    }
    try {
      return await open.outcome.future;
    } finally {
      wait?.cancel();
      lifecycle.dispose();
    }
  }

  /// Answers [open] as pending, once every confirmation under way has ended:
  /// one of them may be the open order's, and answer it.
  Future<void> _giveUp(_OpenOrder<O> open) async {
    await Future.wait(_confirming.values.toList());
    if (!open.outcome.isCompleted) {
      open.outcome.complete(_pending);
    }
  }

  void _onPurchases(List<PurchaseDetails> purchases) {
    for (final purchase in purchases) {
      switch (purchase.status) {
        case PurchaseStatus.pending:
          settle(purchase, _pending);
        case PurchaseStatus.canceled:
          settle(purchase, _cancelled);
        case PurchaseStatus.error:
          fail(
            purchase,
            PurchaseFailure(
              PurchaseFailureKind.unexpected,
              message: purchase.error?.code ?? '',
            ),
          );
        case PurchaseStatus.purchased || PurchaseStatus.restored:
          unawaited(confirm(purchase));
      }
    }
  }

  /// Sends [purchase] to the server unless [isDue] holds it back, or joins
  /// the confirmation of it already under way.
  ///
  /// A transaction the store reports with nothing to send answers the order
  /// it is for as pending: the store reports it again, with what is to be
  /// sent, when asked for what it holds unfinished.
  @protected
  Future<void> confirm(PurchaseDetails purchase, {bool immediately = false}) {
    final transaction = purchase.verificationData.serverVerificationData;
    if (transaction.isEmpty) {
      settle(purchase, _pending);
      return Future.value();
    }
    if (!isDue(transaction, immediately: immediately)) {
      return Future.value();
    }
    return _confirming[transaction] ??= _confirmAndAnswer(
      purchase,
      transaction,
    );
  }

  /// Confirms [transaction] and answers the open order it is for once it is
  /// no longer being confirmed, so a reconcile the answer lets run sends it
  /// again rather than waiting on the confirmation that has just ended.
  Future<void> _confirmAndAnswer(
    PurchaseDetails purchase,
    String transaction,
  ) async {
    O? outcome;
    PurchaseFailure? failure;
    try {
      outcome = await _confirmOnce(purchase, transaction);
    } on PurchaseFailure catch (error) {
      failure = error.asStoreCompleted();
    } finally {
      _doneConfirming(transaction);
    }
    if (failure != null) {
      fail(purchase, failure);
    } else if (outcome != null) {
      settle(purchase, outcome);
    }
  }

  /// Takes [transaction] out of those being confirmed. The future it drops
  /// is the one ending here, which nothing is left to wait on.
  void _doneConfirming(String transaction) => _confirming.remove(transaction);

  /// The outcome confirming [transaction] answers its order with, or `null`
  /// for one this does not take.
  ///
  /// Throws the [PurchaseFailure] the order ends in.
  Future<O?> _confirmOnce(PurchaseDetails purchase, String transaction) async {
    if (!await takes(purchase, transaction)) {
      return null;
    }
    unconfirmed[transaction] = purchase;
    // A refusal is for the reader who sent it, who may have signed out by the
    // time it is answered.
    final reader = readerId();
    final O outcome;
    try {
      outcome = await sendToServer(purchase, transaction);
    } on PurchaseFailure catch (failure) {
      _holdBack(transaction, reader, failure);
      return onRefused(purchase, transaction, failure);
    }
    forget(transaction);
    if (!_recorded.isClosed) {
      _recorded.add(purchase.productID);
    }
    await finishQuietly(purchase);
    return outcome;
  }

  /// Keeps [transaction] back after the server refused it with [failure]: for
  /// as long as [reader] is signed in when the refusal is for good, and for a
  /// wait doubled from the last one otherwise, and for at least the wait the
  /// server named, where it named one. A session the server no longer takes
  /// is sent again on sign-in, with no wait left from an earlier failure.
  void _holdBack(String transaction, String reader, PurchaseFailure failure) {
    switch (failure.kind) {
      case PurchaseFailureKind.otherAccount ||
          PurchaseFailureKind.transactionRefused:
        _refused[transaction] = reader;
        _retries.remove(transaction);
      case PurchaseFailureKind.sessionExpired:
        _retries.remove(transaction);
      case _:
        _spaceOut(transaction, failure);
    }
  }

  void _spaceOut(String transaction, PurchaseFailure failure) {
    final previous = _retries[transaction]?.wait;
    final wait = previous == null
        ? _firstRetryWait
        : previous * 2 < _longestRetryWait
        ? previous * 2
        : _longestRetryWait;
    final sent = now();
    final retryAfter = failure.retryAfter;
    final notBefore = retryAfter == null ? null : sent.add(retryAfter);
    final at = sent.add(wait);
    _retries[transaction] = (
      at: notBefore != null && notBefore.isAfter(at) ? notBefore : at,
      wait: wait,
      notBefore: notBefore,
      failure: failure,
    );
  }

  /// Drops [transaction] as one the server has yet to record, along with
  /// whatever held it back, for one that is finished with the store rather
  /// than sent again: a transaction the store reports again is then sent
  /// again, and finished when the server answers it the same way.
  @protected
  void forget(String transaction) {
    unconfirmed.remove(transaction);
    _refused.remove(transaction);
    _retries.remove(transaction);
  }

  /// Whether the server refused [transaction] for good for the reader signed
  /// in now.
  @protected
  bool isRefused(String transaction) => _refused[transaction] == readerId();

  /// What holds [transaction] back after a failure the server may get past,
  /// or `null` when nothing does.
  @protected
  StoreRetry? retryOf(String transaction) => _retries[transaction];

  /// Whether [transaction] is to be sent to the server now. [immediately] is
  /// set for a reader who asked to check a pending order again.
  @protected
  bool isDue(String transaction, {required bool immediately});

  /// Whether [purchase] is one this sends to the server, rather than one the
  /// other listener to the same store takes, or one the server has already.
  @protected
  Future<bool> takes(PurchaseDetails purchase, String transaction);

  /// Sends [transaction] to the server and answers the outcome of the order
  /// it settles once the server has recorded it.
  ///
  /// Throws [PurchaseFailure] when the server did not record it, which
  /// [onRefused] is then handed.
  @protected
  Future<O> sendToServer(PurchaseDetails purchase, String transaction);

  /// Handles the failure the server's confirmation of [transaction] ended in,
  /// and answers the outcome the order it is for is given, or throws the
  /// failure that order ends in. [transaction] stays in [unconfirmed] unless
  /// this takes it out.
  @protected
  Future<O> onRefused(
    PurchaseDetails purchase,
    String transaction,
    PurchaseFailure failure,
  );

  /// Finishes with the store a transaction the server has recorded.
  @protected
  Future<void> finish(PurchaseDetails purchase);

  /// [finish], where a failure leaves the transaction with the store: the
  /// server has it, the store reports it again, the server answers it the
  /// same way, and it is finished then.
  @protected
  Future<void> finishQuietly(PurchaseDetails purchase) async {
    try {
      await finish(purchase);
    } on Object {
      // Finished on a later report.
    }
  }

  /// Answers the open order [purchase] is for with [outcome].
  @protected
  void settle(PurchaseDetails purchase, O outcome) {
    _openFor(purchase)?.outcome.complete(outcome);
  }

  /// Ends the open order [purchase] is for in [failure].
  @protected
  void fail(PurchaseDetails purchase, PurchaseFailure failure) {
    _openFor(purchase)?.outcome.completeError(failure);
  }

  /// The open order [purchase] answers. A transaction carries the intent it
  /// was bought for, which tells an earlier order of the same product apart;
  /// a pending or cancelled order the store reports without a transaction is
  /// matched by its product, and one Google Play reports without a purchase
  /// names no product either.
  _OpenOrder<O>? _openFor(PurchaseDetails purchase) {
    final open = _open;
    if (open == null || open.outcome.isCompleted) {
      return null;
    }
    final token = _accountToken(purchase);
    if (token.isNotEmpty) {
      return token == open.intent.intentId.toLowerCase() ? open : null;
    }
    final productId = purchase.productID;
    return productId.isEmpty || productId == open.intent.productId
        ? open
        : null;
  }

  /// StoreKit writes the UUID it was handed in capitals.
  static String _accountToken(PurchaseDetails purchase) {
    final token = switch (purchase) {
      SK2PurchaseDetails(:final appAccountToken) => appAccountToken,
      GooglePlayPurchaseDetails(:final billingClientPurchase) =>
        billingClientPurchase.obfuscatedAccountId,
      _ => null,
    };
    return (token ?? '').toLowerCase();
  }
}

/// When a transaction the server could not take may be sent again: `at`, once
/// `wait`, doubled after each failure in a row, is over, and `notBefore`, the
/// time before which the server asked not to be sent it at all, which even a
/// reader asking to check again waits for. `failure` is the refusal that set
/// them.
typedef StoreRetry = ({
  DateTime at,
  Duration wait,
  DateTime? notBefore,
  PurchaseFailure failure,
});

class _OpenOrder<O> {
  _OpenOrder(this.intent);

  final StorePurchaseIntent intent;
  final outcome = Completer<O>();
}
