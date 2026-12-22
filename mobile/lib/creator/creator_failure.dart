import 'package:publira/api/retry_after.dart';

/// Why a read of the reader's own Author pages did not go through.
enum CreatorFailureKind {
  /// DNS, refused connection, timeout, or Connect `unavailable`.
  network,

  /// The API no longer accepts the token the app holds, so the reader signs in
  /// again.
  sessionExpired,

  /// What was asked for is not the reader's to read: the tenant has turned the
  /// pages off or stopped showing sales, the account is not linked to the
  /// creator, or the month is not a closed one.
  unavailable,

  /// Connect `resource_exhausted`: the API, or an edge in front of it, has
  /// answered as many requests from this client as it allows for now, and
  /// asking again before [CreatorFailure.retryAfter] has passed is refused the
  /// same way.
  rateLimited,

  /// Anything else, including Connect `internal`.
  unexpected,
}

/// A failed `CreatorService` call. [kind] is what the UI switches on;
/// [message] is diagnostic only and must not be shown as user-facing copy.
class CreatorFailure implements RetryAfterFailure {
  const CreatorFailure(this.kind, {this.message = '', this.retryAfter});

  final CreatorFailureKind kind;
  final String message;

  /// How long a [CreatorFailureKind.rateLimited] refusal asked the app to wait
  /// before asking again, or `null` when it named no wait.
  @override
  final Duration? retryAfter;

  @override
  String toString() => 'CreatorFailure($kind, $message)';
}
