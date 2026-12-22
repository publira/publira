import 'package:publira/api/retry_after.dart';

/// Why an inbox read or a read mark did not go through.
enum NotificationFailureKind {
  /// DNS, refused connection, timeout, or Connect `unavailable`. The inbox is
  /// online only, so this is also what a device without a network reports.
  network,

  /// The API no longer accepts the token the app holds.
  sessionExpired,

  /// Connect `resource_exhausted`: the API, or an edge in front of it, has
  /// answered as many requests from this client as it allows for now, and
  /// asking again before [NotificationFailure.retryAfter] has passed is refused the
  /// same way.
  rateLimited,

  /// Anything else, including Connect `internal` and a notification that is
  /// not the reader's.
  unexpected,
}

/// A failed notification call. [kind] is what the UI switches on; [message] is
/// diagnostic only and must not be shown as user-facing copy.
class NotificationFailure implements RetryAfterFailure {
  const NotificationFailure(this.kind, {this.message = '', this.retryAfter});

  final NotificationFailureKind kind;
  final String message;

  /// How long a [NotificationFailureKind.rateLimited] refusal asked the app to wait
  /// before asking again, or `null` when it named no wait.
  @override
  final Duration? retryAfter;

  @override
  String toString() => 'NotificationFailure($kind, $message)';
}
