import 'package:publira/api/retry_after.dart';

/// Why an announcement read or a read mark did not go through.
enum AnnouncementFailureKind {
  /// DNS, refused connection, timeout, or Connect `unavailable`. The
  /// announcements are online only, so this is also what a device without a
  /// network reports.
  network,

  /// The API no longer accepts the token the app holds.
  sessionExpired,

  /// The announcement does not exist, or is not one this reader is shown.
  notFound,

  /// Connect `resource_exhausted`: the API, or an edge in front of it, has
  /// answered as many requests from this client as it allows for now, and
  /// asking again before [AnnouncementFailure.retryAfter] has passed is refused the
  /// same way.
  rateLimited,

  /// Anything else, including Connect `internal`.
  unexpected,
}

/// A failed announcement call. [kind] is what the UI switches on; [message]
/// is diagnostic only and must not be shown as user-facing copy.
class AnnouncementFailure implements RetryAfterFailure {
  const AnnouncementFailure(this.kind, {this.message = '', this.retryAfter});

  final AnnouncementFailureKind kind;
  final String message;

  /// How long a [AnnouncementFailureKind.rateLimited] refusal asked the app to wait
  /// before asking again, or `null` when it named no wait.
  @override
  final Duration? retryAfter;

  @override
  String toString() => 'AnnouncementFailure($kind, $message)';
}
