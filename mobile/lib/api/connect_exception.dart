import 'package:publira/api/error_details.dart';

/// A Connect RPC error, classified by the wire `code` (not the message).
class ConnectException implements Exception {
  const ConnectException({
    required this.code,
    required this.message,
    this.fieldViolations = const [],
    this.fieldViolationReasons = const [],
    this.reasons = const [],
    this.retryAfter,
  });

  /// Connect code such as `not_found` or `unavailable`. Transport and invalid
  /// responses use the closest synthetic Connect code for UI classification.
  final String code;
  final String message;

  /// The request fields a `google.rpc.BadRequest` detail names, spelled as
  /// the proto spells them (`agreed_page_version_ids`).
  final List<String> fieldViolations;

  /// The violations behind [fieldViolations] that carry a reason, such as
  /// `PASSWORD_TOO_SHORT`, which tells apart the refusals of one field.
  final List<FieldViolation> fieldViolationReasons;

  /// Whether the API refused [field] for [reason].
  bool refusedField(String field, String reason) => fieldViolationReasons.any(
    (violation) => violation.field == field && violation.reason == reason,
  );

  /// The reasons the API's own `google.rpc.ErrorInfo` details carry, such as
  /// `READER_CREDITED_ON_EPISODE`, which tell apart refusals that share a
  /// [code].
  final List<String> reasons;

  /// How long the refusal asked the caller to wait before asking again, read
  /// from its `Retry-After`, or `null` when it named no wait.
  final Duration? retryAfter;

  bool get isNotFound => code == 'not_found' || code == 'permission_denied';

  bool get isUnavailable =>
      code == 'unavailable' || code == 'deadline_exceeded';

  /// The tenant the app was built for is suspended, so the API refuses every
  /// request for it until it is resumed.
  bool get isTenantSuspended =>
      code == 'failed_precondition' && reasons.contains(tenantSuspendedReason);

  /// The signed-in reader owes an agreement to a revised terms of service or
  /// privacy policy, which the API asks before it does this for them.
  bool get isLegalPageAgreementRequired =>
      code == 'failed_precondition' &&
      reasons.contains(legalPageAgreementRequiredReason);

  @override
  String toString() => 'ConnectException($code, $message)';
}
