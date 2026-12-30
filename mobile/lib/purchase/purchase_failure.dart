import 'package:publira/api/retry_after.dart';

/// Why a purchase call did not go through.
enum PurchaseFailureKind {
  /// DNS, refused connection, timeout, or Connect `unavailable`.
  network,

  /// The API no longer accepts the token the app holds, so the reader signs in
  /// again before a checkout can start.
  sessionExpired,

  /// The reader already holds a purchase of the episode, so there is nothing
  /// to pay for and the episode opens instead.
  alreadyPurchased,

  /// The episode or its series is not public any more.
  gone,

  /// The device's store cannot take a payment: no store account, purchases
  /// restricted, or no store at all.
  storeUnavailable,

  /// The tenant does not sell the episode through the store right now: the
  /// store is not ready, or has no product for the episode's price. For a
  /// tip, the amount the reader picked is not one the tenant takes.
  notSold,

  /// The store has not settled the transaction yet (Ask to Buy, a Play
  /// pending purchase), so it is confirmed again later.
  notSettled,

  /// What the store charged is another account's of the tenant, which keeps
  /// it: a subscription recorded for that account, restored while signed in
  /// to a second one, or a purchase bought on an intent another reader
  /// opened.
  otherAccount,

  /// The server refused the store's transaction as one it will never record:
  /// it names no intent the reader opened for the product it bought, or it
  /// is not of the tenant's app. Sending it again is refused the same way.
  transactionRefused,

  /// No code of the tenant's is spelled so, or it is deleted, paused, or has
  /// not started.
  promotionCodeInvalid,

  /// The promotion code's window has closed.
  promotionCodeExpired,

  /// The promotion code has been redeemed as often as it may be.
  promotionCodeExhausted,

  /// The reader has redeemed the promotion code as often as one reader may.
  promotionCodeAlreadyRedeemed,

  /// The promotion code does not apply to what the reader is buying.
  promotionCodeNotApplicable,

  /// The tenant's store sells no product at the price the promotion code
  /// leaves, so the app cannot charge it.
  promotionCodeNotInApp,

  /// Connect `resource_exhausted`: the API, or an edge in front of it, has
  /// answered as many calls as it allows for now, and one sent again before
  /// [PurchaseFailure.retryAfter] has passed is refused the same way. A
  /// transaction the store has charged is confirmed once the allowance is back.
  rateLimited,

  /// The server failed on its own while confirming a transaction the store
  /// has charged (`internal`, `unknown`), so another attempt may get past it.
  serverFault,

  /// Anything else, including a tenant that has stopped taking payments.
  unexpected,
}

/// A failed purchase call. [kind] is what the UI switches on; [message] is
/// diagnostic only and must not be shown as user-facing copy.
class PurchaseFailure implements RetryAfterFailure {
  const PurchaseFailure(
    this.kind, {
    this.message = '',
    this.retryAfter,
    this.storeCompleted = false,
  });

  final PurchaseFailureKind kind;
  final String message;

  /// How long the server asked to be left before the call is sent again, read
  /// from its `Retry-After`, or `null` when it named no wait.
  @override
  final Duration? retryAfter;

  /// Whether the store had completed the order before the call failed, so the
  /// reader is told of that rather than to buy again. The store has charged
  /// them by then, except for a subscription that opens with a free trial.
  /// [kind] alone does not say: starting an order and confirming its
  /// transaction can both end in [PurchaseFailureKind.gone] or
  /// [PurchaseFailureKind.unexpected].
  final bool storeCompleted;

  /// This failure, of an order the store has completed.
  PurchaseFailure asStoreCompleted() => PurchaseFailure(
    kind,
    message: message,
    retryAfter: retryAfter,
    storeCompleted: true,
  );

  @override
  String toString() => 'PurchaseFailure($kind, $message)';
}
