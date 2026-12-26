import 'package:publira/auth/auth_failure.dart';
import 'package:publira/l10n/gen/app_messages.dart';

/// What an account screen says about a failure any call can meet, in the
/// words every screen uses for it.
///
/// Any call of the public API can be refused for its rate, so a screen passes
/// every kind it has no words of its own for through here: [fallback] is what
/// it calls the rest.
String authFailureCopy(
  AppMessages messages,
  AuthFailureKind kind,
  String fallback,
) => switch (kind) {
  AuthFailureKind.network => messages.errorsRpcUnavailable,
  AuthFailureKind.rateLimited => messages.errorsRpcRateLimited,
  _ => fallback,
};

/// Why an attempt failed on a screen that names [Reason]s of its own, such as
/// a passkey sheet the reader closed: the kind the call was refused with,
/// `unexpected` where no call was made, and the reason whose words are the
/// fallback [authFailureCopy] takes.
typedef ScreenFailure<Reason> = ({AuthFailureKind kind, Reason reason});
