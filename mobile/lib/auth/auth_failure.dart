import 'package:publira/api/retry_after.dart';

/// Why a sign-in, a sign-up, a password reset, or a session check did not
/// produce what the screen asked for.
enum AuthFailureKind {
  /// The email and password pair was rejected.
  invalidCredentials,

  /// The account exists but has not confirmed its email address yet, so the
  /// reader opens the link in the confirmation email before signing in.
  emailNotVerified,

  /// An administrator suspended the account, which no mail of the reader's
  /// lifts, so the reader asks the people who run the tenant instead.
  accountSuspended,

  /// The API no longer accepts the token the app had stored, so the reader
  /// signs in again.
  sessionExpired,

  /// The API would not take what the form sent — an address that is not one,
  /// or a birth date that is not a past calendar date. The form is the only
  /// place that can say which field it was.
  invalidInput,

  /// The current password a signed-in reader confirmed a change to the account
  /// with is not the account's: a field violation on `current_password` or
  /// `password`. The session goes on.
  wrongPassword,

  /// The API would not set a new password with fewer characters than it
  /// takes: a field violation with the reason `PASSWORD_TOO_SHORT` on the
  /// field that carried it.
  passwordTooShort,

  /// The API would not set a new password with more bytes than it takes: a
  /// field violation with the reason `PASSWORD_TOO_LONG`.
  passwordTooLong,

  /// The API would not set a new password that is among the most common ones,
  /// or is the account's own email address: a field violation with the reason
  /// `PASSWORD_TOO_COMMON`.
  passwordTooCommon,

  /// The tenant does not accept the address, which its email rejection
  /// settings list or whose domain they list: a field violation with the
  /// reason `EMAIL_REFUSED` on the field that carried it. The reader gives
  /// another address rather than sending this one again.
  emailRefused,

  /// The tenant does not accept addresses from disposable email services, and
  /// this is one: a field violation with the reason `EMAIL_DISPOSABLE_DOMAIN`.
  emailDisposableDomain,

  /// The API would not take the birth date as a past calendar date.
  birthDateInvalid,

  /// The account already holds a birth date, which is written only once.
  birthDateAlreadySet,

  /// The caller has asked for more mail than the allowance covers, so the
  /// reader waits rather than trying again straight away.
  rateLimited,

  /// The token an emailed link carried — a confirmation link or a password
  /// reset link — is not one the API issued.
  linkInvalid,

  /// The emailed link was issued, but its time has run out, so the reader
  /// asks for a fresh one.
  linkExpired,

  /// A first sign-in with Apple, Google, or Microsoft would create an account
  /// on a tenant that asks consent to its pages, which the reader has not given
  /// yet, and the API refused it with a field violation on
  /// `agreed_page_version_ids`. The same token is sent again with the consent.
  consentRequired,

  /// The API will not sign this Apple, Google, or Microsoft account in: the
  /// tenant has turned the provider off, the provider does not vouch for the
  /// address, or the account holding it is linked to another account of the
  /// provider.
  providerRefused,

  /// The Apple, Google, or Microsoft account a link was asked for signs in to
  /// another reader already, which unlinks it before it links here.
  linkedToAnotherAccount,

  /// The account already has an account of the provider a link was asked
  /// for, which it unlinks before linking another.
  providerAlreadyLinked,

  /// The provider or the passkey is the last way an account without a
  /// password signs in, so it stays.
  lastSignInMethod,

  /// The account holds as many passkeys as it may, so one is removed before
  /// another is added.
  passkeyLimit,

  /// The tenant already holds the passkey the authenticator created.
  passkeyAlreadyRegistered,

  /// The passkey is no longer the reader's, removed from another device or
  /// the site since the list was read.
  passkeyNotFound,

  /// The API did not take the assertion a passkey made to confirm a step,
  /// which the reader tries again rather than taking it for a typo.
  passkeyRefused,

  /// The account is the tenant's last active tenant admin, which the API keeps
  /// so someone can still sign in to the console. Another member is made a
  /// tenant admin before it is deleted.
  lastTenantAdmin,

  /// The API would not make an icon of the uploaded image.
  iconRefused,

  /// The tenant's reader icon policy does not allow the change, because it
  /// changed after the account screen read it.
  iconNotAllowed,

  /// The tenant no longer holds the preset the reader picked.
  iconPresetUnavailable,

  /// The install has no object store to keep an icon in, which the reader
  /// can do nothing about.
  storageNotConfigured,

  /// A request of the reader's for their archive is still being prepared,
  /// which the API lets them have one of at a time.
  dataExportInProgress,

  /// The reader has no archive to download: the one the account screen showed
  /// expired, or was deleted, since it was read.
  dataExportGone,

  /// The API turned away a multi-factor authentication code: not the
  /// authenticator's current one, or a recovery code that is not the
  /// account's or has been used. Each one counts toward [mfaLocked].
  mfaInvalidCode,

  /// Too many wrong multi-factor authentication codes: every code is refused for a
  /// while, the right one included.
  mfaLocked,

  /// The account is staff who sign in to the tenant's console with a passkey,
  /// which this app cannot ask for, so its authenticator is set up there.
  mfaSetUpInConsole,

  /// DNS, refused connection, timeout, or Connect `unavailable`.
  network,

  /// Anything else, including Connect `internal`.
  unexpected,
}

/// A failed sign-in or session check. [kind] is what the UI switches on;
/// [message] is diagnostic only and must not be shown as user-facing copy.
class AuthFailure implements RetryAfterFailure {
  const AuthFailure(this.kind, {this.message = '', this.retryAfter});

  final AuthFailureKind kind;
  final String message;

  /// How long a [AuthFailureKind.rateLimited] refusal asked the app to wait
  /// before asking again, or `null` when it named no wait.
  @override
  final Duration? retryAfter;

  @override
  String toString() => 'AuthFailure($kind, $message)';
}
