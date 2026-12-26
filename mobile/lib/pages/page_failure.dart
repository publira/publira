import 'package:publira/api/retry_after.dart';

/// Why a published page, or the set of them, could not be read.
enum PageFailureKind {
  /// DNS, refused connection, timeout, or Connect `unavailable`.
  network,

  /// Connect `unauthenticated`: the API refused the session the read was sent
  /// with, which a guest reads the same page without.
  sessionExpired,

  /// No page is published at the slug asked for.
  notFound,

  /// Connect `resource_exhausted`: the API, or an edge in front of it, has
  /// answered as many requests from this client as it allows for now, and
  /// asking again before [PageFailure.retryAfter] has passed is refused the
  /// same way.
  rateLimited,

  /// Anything else, including Connect `internal`.
  unexpected,
}

/// A failed page read. [kind] is what the UI switches on; [message] is
/// diagnostic only and must not be shown as user-facing copy.
class PageFailure implements RetryAfterFailure {
  const PageFailure(this.kind, {this.message = '', this.retryAfter});

  final PageFailureKind kind;
  final String message;

  /// How long a [PageFailureKind.rateLimited] refusal asked the app to wait
  /// before asking again, or `null` when it named no wait.
  @override
  final Duration? retryAfter;

  @override
  String toString() => 'PageFailure($kind, $message)';
}
