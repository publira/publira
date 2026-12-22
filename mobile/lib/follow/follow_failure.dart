import 'package:publira/api/retry_after.dart';

/// Why a follow read or a follow the reader asked for did not go through.
enum FollowFailureKind {
  /// DNS, refused connection, timeout, or Connect `unavailable`. What a reader
  /// follows is online only, so this is also what a series screen opened from
  /// the device reports.
  network,

  /// The API no longer accepts the token the app holds, so the reader signs in
  /// again before what they follow can change.
  sessionExpired,

  /// The target is not public any more, which is what a series unpublished
  /// since the screen opened answers.
  gone,

  /// Connect `resource_exhausted`: the API, or an edge in front of it, has
  /// answered as many requests from this client as it allows for now, and
  /// asking again before [FollowFailure.retryAfter] has passed is refused the
  /// same way.
  rateLimited,

  /// Anything else, including Connect `internal`.
  unexpected,
}

/// A failed follow call. [kind] is what the UI switches on; [message] is
/// diagnostic only and must not be shown as user-facing copy.
class FollowFailure implements RetryAfterFailure {
  const FollowFailure(this.kind, {this.message = '', this.retryAfter});

  final FollowFailureKind kind;
  final String message;

  /// How long a [FollowFailureKind.rateLimited] refusal asked the app to wait
  /// before asking again, or `null` when it named no wait.
  @override
  final Duration? retryAfter;

  @override
  String toString() => 'FollowFailure($kind, $message)';
}
