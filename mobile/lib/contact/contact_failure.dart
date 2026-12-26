import 'package:publira/api/retry_after.dart';

/// Why a message the reader sent to the tenant was not accepted.
enum ContactFailureKind {
  /// DNS, refused connection, timeout, or Connect `unavailable`.
  network,

  /// Connect `invalid_argument`: the API refused what the form held, which a
  /// form that checks the same limits only sees for an address it could not
  /// judge.
  invalid,

  /// Connect `resource_exhausted`: the reader or their client has sent as many
  /// messages as the API allows for now.
  rateLimited,

  /// Connect `already_exists`: this message already reached the tenant.
  duplicate,

  /// Anything else, including Connect `internal`.
  unexpected,
}

/// A failed contact submission. [kind] is what the UI switches on; [message]
/// is diagnostic only and must not be shown as user-facing copy.
class ContactFailure implements RetryAfterFailure {
  const ContactFailure(this.kind, {this.message = '', this.retryAfter});

  final ContactFailureKind kind;
  final String message;

  /// How long a [ContactFailureKind.rateLimited] refusal asked the app to wait
  /// before asking again, or `null` when it named no wait.
  @override
  final Duration? retryAfter;

  @override
  String toString() => 'ContactFailure($kind, $message)';
}
