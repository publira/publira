import 'package:publira/api/connect_exception.dart';
import 'package:publira/api/retry_after.dart';

/// The failure a repository throws for [error], which [create] builds, usually
/// the constructor of the repository's failure type.
///
/// The refusals any call can meet are classified here alone: [network],
/// [rateLimited] with the wait the refusal named, and [sessionExpired]. A
/// repository whose calls read `unauthenticated` as something else names that
/// kind instead.
///
/// [other] is asked about every other refusal and answers `null` for one that
/// means nothing particular to the repository. That one is [gone] for a
/// `not_found` or a `permission_denied`, where the repository names such a
/// kind, and [unexpected] otherwise.
F connectFailure<F extends RetryAfterFailure, K extends Enum>(
  ConnectException error,
  F Function(K kind, {String message, Duration? retryAfter}) create, {
  required K network,
  required K rateLimited,
  required K sessionExpired,
  required K unexpected,
  K? gone,
  K? Function(ConnectException error)? other,
}) {
  if (error.isUnavailable) {
    return create(network, message: error.message);
  }
  return switch (error.code) {
    'resource_exhausted' => create(
      rateLimited,
      message: error.message,
      retryAfter: error.retryAfter,
    ),
    'unauthenticated' => create(sessionExpired, message: error.message),
    _ => create(
      other?.call(error) ?? (error.isNotFound ? gone : null) ?? unexpected,
      message: error.message,
    ),
  };
}
