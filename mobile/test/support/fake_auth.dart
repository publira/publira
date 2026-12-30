import 'dart:async';

import 'package:publira/auth/step_confirmation.dart';
import 'package:publira/auth/account_icon.dart';
import 'package:publira/auth/auth_controller.dart';
import 'package:publira/auth/auth_failure.dart';
import 'package:publira/auth/auth_repository.dart';
import 'package:publira/auth/auth_session.dart';
import 'package:publira/auth/data_export.dart';
import 'package:publira/auth/email_change.dart';
import 'package:publira/auth/identity_provider.dart';
import 'package:publira/auth/login_device_store.dart';
import 'package:publira/auth/notification_settings.dart';
import 'package:publira/auth/passkey.dart';
import 'package:publira/auth/provider_sign_in.dart';
import 'package:publira/auth/reader_age.dart';
import 'package:publira/auth/reader_icon_policy.dart';
import 'package:publira/auth/session_store.dart';
import 'package:publira/auth/sign_up_requirements.dart';
import 'package:publira/auth/two_step_verification.dart';

/// [SessionStore] that keeps the session in memory.
///
/// `flutter test` has no platform keychain behind `SecureSessionStore`, and a
/// widget test wants to seed the stored session anyway.
class InMemorySessionStore implements SessionStore {
  InMemorySessionStore({this.session, this.writeError, this.clearError});

  AuthSession? session;

  /// Thrown by [write], standing in for a keychain that refuses one.
  Object? writeError;

  /// Thrown by [clear], standing in for a keychain that refuses to forget.
  Object? clearError;

  /// Held by [clear] after it has forgotten the session, standing in for a
  /// keychain slow to answer a delete it has already carried out, so a write
  /// that comes after it is applied after it, as on the platform.
  Completer<void>? clearGate;

  @override
  Future<AuthSession?> read() async => session;

  @override
  Future<void> write(AuthSession session) async {
    final error = writeError;
    if (error != null) {
      throw error;
    }
    this.session = session;
  }

  @override
  Future<void> clear() async {
    final error = clearError;
    if (error != null) {
      throw error;
    }
    session = null;
    await clearGate?.future;
  }
}

/// [LoginDeviceStore] that keeps the device in memory, for the same reason
/// as [InMemorySessionStore].
class InMemoryLoginDeviceStore implements LoginDeviceStore {
  InMemoryLoginDeviceStore({this.device, this.readError, this.writeError});

  LoginDevice? device;

  /// Thrown by [read], standing in for a keychain that cannot be read.
  Object? readError;

  /// Thrown by [write], standing in for a keychain that refuses one.
  Object? writeError;

  @override
  Future<LoginDevice?> read() async {
    final error = readError;
    if (error != null) {
      throw error;
    }
    return device;
  }

  @override
  Future<void> write(LoginDevice device) async {
    final error = writeError;
    if (error != null) {
      throw error;
    }
    this.device = device;
  }
}

/// [AuthRepository] that answers from what a test sets on it.
class FakeAuthRepository implements AuthRepository {
  FakeAuthRepository({
    this.session = fakeSession,
    this.signInFailure,
    this.refreshFailure,
    this.birthDate = '',
    this.verification = AgeVerification.checked,
    this.birthDateFailure,
    this.recordFailure,
    this.email = 'member@example.com',
    this.emailFailure,
  });

  /// What [signIn] returns, and what [refresh] echoes the user of.
  AuthSession session;
  AuthFailure? signInFailure;
  AuthFailure? refreshFailure;

  /// The `YYYY-MM-DD` the account holds, empty while it holds none.
  /// [recordBirthDate] writes it.
  String birthDate;

  AgeVerification verification;

  /// The pages the tenant asks a sign-up to agree to, none by default.
  LegalPage? termsPage;
  LegalPage? privacyPage;

  /// The locales [readSignUpRequirements] has been asked for, in order.
  final signUpRequirementsLocales = <String>[];

  /// The locales [readTenantLegalPages] has been asked for, in order.
  final tenantLegalPagesLocales = <String>[];

  /// Thrown by [readTenantLegalPages], standing in for an API that cannot
  /// be reached.
  AuthFailure? tenantLegalPagesFailure;

  /// The pages the reader owes an agreement to, none by default, which
  /// [agreeToLegalPages] settles for each version it is sent.
  List<LegalPage> owedLegalPages = const [];

  /// The locales [readOwedLegalPages] has been asked for, in order.
  final owedLegalPagesLocales = <String>[];

  /// The versions [agreeToLegalPages] was sent, one list per call.
  final legalPageAgreements = <List<String>>[];

  /// Thrown by [readOwedLegalPages] and [agreeToLegalPages], standing in for
  /// an API that cannot be reached or refuses.
  AuthFailure? legalPageAgreementFailure;

  /// Held open by a test that needs to act while [readOwedLegalPages], or
  /// [agreeToLegalPages], is in flight. [readOwedLegalPages] answers with the
  /// pages owed when it was called, the way a read the API answered before
  /// an agreement was recorded does.
  Completer<void>? owedLegalPagesGate;
  Completer<void>? agreeToLegalPagesGate;

  /// Thrown by [readReaderAge] and [readSignUpRequirements], standing in for
  /// an account, or a tenant, that cannot be read.
  AuthFailure? birthDateFailure;

  /// Thrown by [recordBirthDate], standing in for an API that refuses it.
  AuthFailure? recordFailure;

  /// What [readEmail] answers, and [emailFailure] what it throws instead.
  String email;
  AuthFailure? emailFailure;

  /// What the account holds about notifications, which
  /// [updateNotificationSettings] writes. Every cell at
  /// [notificationCellDefault], as the API answers an account that has saved
  /// nothing.
  var notificationSettings = const NotificationSettings(preferences: {});

  /// Thrown by [readNotificationSettings], standing in for settings that
  /// cannot be read.
  AuthFailure? notificationSettingsFailure;

  /// Thrown by [updateNotificationSettings], standing in for an API that
  /// refuses the change.
  AuthFailure? updateNotificationSettingsFailure;

  /// Held open by a test that needs to act while
  /// [updateNotificationSettings] is in flight.
  Completer<void>? updateNotificationSettingsGate;

  /// What [updateNotificationSettings] has been asked to write, one entry per
  /// request, in order.
  final notificationSettingsUpdates =
      <({NotificationSettings current, Map<NotificationCell, bool> cells})>[];

  /// The reader's latest request for their archive, which
  /// [requestDataExport] replaces with a pending one, and `null` while there
  /// is none.
  DataExport? dataExport;

  /// Thrown by [readDataExport], [requestDataExport], and
  /// [downloadDataExport], standing in for an API that cannot be reached or
  /// refuses.
  AuthFailure? dataExportReadFailure;
  AuthFailure? dataExportRequestFailure;
  AuthFailure? dataExportDownloadFailure;

  /// The pieces [downloadDataExport] sends of the archive.
  List<List<int>> dataExportArchive = const [];

  /// How many times [readDataExport] and [requestDataExport] were called.
  var dataExportReads = 0;
  var dataExportRequests = 0;

  /// Held open by a test that needs to act while [readEmail] is in flight.
  Completer<void>? emailGate;

  /// The zone [readReaderAge] reports. Seoul has no daylight saving, so a
  /// test's arithmetic about its calendar day does not drift with the season.
  static const timeZone = 'Asia/Seoul';

  /// Held open by a test that needs to act while [refresh] is still in flight.
  Completer<void>? refreshGate;

  String? lastEmail;
  String? lastPassword;
  var refreshCount = 0;

  /// What [signUp] was last called with, `null` until it has been called.
  SignUpCall? lastSignUp;

  /// Thrown by [signUp], standing in for an API that refuses it.
  AuthFailure? signUpFailure;

  /// The tokens [verifyEmail] accepts. Anything else is answered the way the
  /// API answers a token it never issued.
  Set<String> verificationTokens = {};

  /// Thrown by [verifyEmail] in place of reading [verificationTokens],
  /// standing in for a link whose time has run out or an API that is gone.
  AuthFailure? verifyEmailFailure;

  /// The addresses [requestEmailVerification] has been asked for, in order.
  final requestedVerifications = <String>[];

  /// Thrown by [requestEmailVerification].
  AuthFailure? requestVerificationFailure;

  /// The addresses [requestPasswordReset] has been asked for, in order.
  final requestedPasswordResets = <String>[];

  /// Thrown by [requestPasswordReset].
  AuthFailure? requestResetFailure;

  /// The tokens [confirmPasswordReset] accepts. Anything else is answered the
  /// way the API answers a token it never issued.
  Set<String> resetTokens = {};

  /// Thrown by [confirmPasswordReset] in place of reading [resetTokens],
  /// standing in for a link whose time has run out or an API that is gone.
  AuthFailure? confirmResetFailure;

  /// The password [confirmPasswordReset] last set, `null` until it has.
  String? resetPassword;

  /// What [refresh] throws once [confirmPasswordReset] has succeeded, which is
  /// how the API answers a session of the account whose password it replaced.
  /// `null` leaves [refreshFailure] alone, the way a session of some other
  /// account is still good.
  AuthFailure? refreshFailureAfterReset = const AuthFailure(
    AuthFailureKind.sessionExpired,
  );

  /// The password [changePassword], [requestEmailChange], and
  /// [deleteAccount] check the one they are given against, the way the API
  /// does. [changePassword] replaces it.
  String password = 'current-password';

  /// Thrown by [updateName], [changePassword], [requestEmailChange], and
  /// [deleteAccount] in place of what they would otherwise do, standing in
  /// for an API that is gone or a session it has stopped accepting.
  AuthFailure? accountFailure;

  /// The names [updateName] has been asked for, in order.
  final renames = <String>[];

  /// Held open by a test that needs to act while [updateName] is in flight.
  Completer<void>? renameGate;

  /// The images [uploadIcon] has been sent, in order.
  final iconUploads = <AccountIconUpload>[];

  /// How many times [removeIcon] has been asked.
  var iconRemovals = 0;

  /// Thrown by [uploadIcon] and [removeIcon] in place of changing the icon.
  AuthFailure? iconFailure;

  /// Held open by a test that needs to see the screen while [uploadIcon] or
  /// [removeIcon] is in flight.
  Completer<void>? iconGate;

  /// The icon URL the account shows after each upload, numbered by the
  /// upload, since the API stores a replaced icon under a new URL.
  static Uri uploadedIconUrl(int upload) =>
      Uri.parse('http://images.test/user-icons/$upload.png');

  /// The presets [selectIcon] has been asked for, in order.
  final iconSelections = <String>[];

  /// What [readIconChoice] answers with, which a test changes to stand in
  /// for a tenant that changes its policy while the screen is open.
  ReaderIconChoice iconChoice = const ReaderIconUpload();

  /// Thrown by [readIconChoice] in place of [iconChoice].
  AuthFailure? iconChoiceFailure;

  /// How many times [readIconChoice] has been asked.
  var iconChoiceReads = 0;

  /// The URL a preset is drawn from, and the one the account shows once the
  /// preset is picked.
  static Uri presetIconUrl(String presetId) =>
      Uri.parse('http://images.test/reader-icon-presets/$presetId.png');

  /// Held open by a test that needs to act while [changePassword] is in
  /// flight.
  Completer<void>? changePasswordGate;

  /// The token [changePassword] hands back.
  static const changedAccessToken = 'changed-access-token';

  /// What [requestEmailChange] and [requestEmailChangeWithProvider] have been
  /// asked for, in order.
  final emailChanges = <EmailChangeCall>[];

  /// What [confirmEmailChange] answers for each token it accepts. Anything
  /// else is answered the way the API answers a token it never issued.
  Map<String, EmailChangeProgress> emailChangeTokens = {};

  /// Thrown by [confirmEmailChange] in place of reading
  /// [emailChangeTokens].
  AuthFailure? confirmEmailChangeFailure;

  /// Set once [deleteAccount] has gone through, after which [refresh] refuses
  /// the session the way the API refuses one of an account it no longer has.
  var deleted = false;

  /// The access tokens [signOut] has been told were dropped, in order.
  final signedOut = <String>[];

  /// Thrown by [signOut], standing in for an API that cannot be reached.
  AuthFailure? signOutFailure;

  /// What [readSignInProviders] answers, none by default.
  SignInProviders signInProviders = SignInProviders.none;

  /// What [signInWithProvider] was called with, in order.
  final providerSignIns = <ProviderSignInCall>[];

  /// Thrown by [signInWithProvider] in turn, one per call, until none is left;
  /// standing in for the consent the API asks for, or a refusal.
  final providerSignInFailures = <AuthFailure>[];

  /// Held open by a test that needs to act while [signInWithProvider] is in
  /// flight.
  Completer<void>? providerSignInGate;

  /// What [readLinkedIdentities] answers, and [unlinkIdentity] removes from.
  /// [requestEmailChangeWithProvider] accepts a sign-in to any of them.
  List<LinkedIdentity> identities = const [];
  bool hasPassword = true;

  /// Thrown by [readLinkedIdentities].
  AuthFailure? identitiesFailure;

  /// Thrown by [unlinkIdentity] once the confirmation is taken, in place of
  /// unlinking.
  AuthFailure? unlinkFailure;

  /// Held open by a test that needs to act while [readLinkedIdentities] is in
  /// flight.
  Completer<void>? identitiesGate;

  /// The credentials [linkIdentity] was asked to link, in order.
  final linkCredentials = <ProviderCredential>[];

  /// Thrown by [linkIdentity] in place of linking, standing in for a refusal.
  AuthFailure? linkFailure;

  /// The credentials [deleteAccountWithProvider] was confirmed with.
  final deletionCredentials = <ProviderCredential>[];

  /// The assertions [deleteAccountWithPasskey] was confirmed with.
  final deletionPasskeyCredentials = <String>[];

  /// Held open by a test that needs to act while [signOut] is in flight.
  Completer<void>? signOutGate;

  /// What [readPasskeys] answers, which [finishPasskeyRegistration],
  /// [renamePasskey], and [deletePasskey] change.
  List<Passkey> passkeys = const [];

  /// Thrown by [readPasskeys].
  AuthFailure? passkeysFailure;

  /// Becomes [passkeysFailure] once [deletePasskey] has removed a passkey,
  /// standing in for an API that is gone by the time the list is read again.
  AuthFailure? passkeysFailureAfterRemoval;

  /// Thrown by [signInWithPasskey], standing in for a passkey the site does
  /// not take or an API that cannot be reached.
  AuthFailure? passkeySignInFailure;

  /// Thrown by [beginPasskeyRegistration], standing in for an account that
  /// holds as many passkeys as it may.
  AuthFailure? beginPasskeyRegistrationFailure;

  /// Thrown by [finishPasskeyRegistration] in place of storing the passkey,
  /// standing in for a refusal.
  AuthFailure? passkeyRegistrationFailure;

  /// Thrown by [renamePasskey] in place of renaming.
  AuthFailure? renamePasskeyFailure;

  /// The credentials [signInWithPasskey] and [finishPasskeyRegistration] were
  /// sent, in order.
  final passkeyCredentials = <String>[];

  /// The names [renamePasskey] was asked for, by passkey, in order.
  final passkeyRenames = <(String, String)>[];

  /// Whether the account holds a confirmed authenticator, which makes
  /// [signIn] and [signInWithProvider] answer [mfaChallenge] in place of a
  /// session. [confirmMfaEnrollment] turns it on and the disables off.
  var mfaEnabled = false;

  /// When [mfaEnabled] was turned on, as [readMfaStatus] answers it.
  DateTime? mfaEnabledAt;

  /// The authenticator's current code, which every step that asks for one
  /// takes.
  static const mfaCode = '123456';

  /// The recovery codes the account still holds, one of which [verifyMfa]
  /// and the disables take once each.
  List<String> mfaRecoveryCodes = const [];

  /// What [signIn] and [signInWithProvider] answer an account with
  /// [mfaEnabled], and the only challenge [verifyMfa] takes.
  static final mfaChallenge = MfaChallenge(
    token: 'fake-challenge',
    expiresAt: DateTime.utc(2100),
  );

  /// The wrong codes [verifyMfa] takes before every code is
  /// [AuthFailureKind.mfaLocked], as the API locks the account.
  var mfaLockAfter = 5;
  var mfaWrongCodes = 0;

  /// Set once [verifyMfa] has bought a session with [mfaChallenge], or by a
  /// test whose challenge has run out: [verifyMfa] then answers it as the
  /// API answers one it no longer takes.
  var mfaChallengeSpent = false;

  /// The codes [verifyMfa] was sent, in order.
  final mfaVerifications = <String>[];

  /// Thrown by [readMfaStatus] and [startMfaEnrollment], standing in for an
  /// API that cannot be reached or refuses.
  AuthFailure? mfaStatusFailure;
  AuthFailure? mfaStartFailure;

  /// Thrown by every step that takes a code before the code is checked,
  /// standing in for an API that cannot be reached or refuses.
  AuthFailure? mfaCodeFailure;

  /// The confirmations the disables were sent: the password, or the
  /// provider's or the passkey's credential, with the code.
  final mfaDisables = <({Object confirmation, String code})>[];

  /// The options [beginPasskeySignIn] answers with.
  static const requestOptionsJson = '{"challenge":"sign-in"}';

  /// The options [beginPasskeyRegistration] answers with.
  static const creationOptionsJson = '{"challenge":"registration"}';

  /// The options [beginPasskeyConfirmation] answers with.
  static const confirmationOptionsJson = '{"challenge":"confirmation"}';

  @override
  Future<AuthSession> signIn({
    required String email,
    required String password,
  }) async {
    lastEmail = email;
    lastPassword = password;
    final failure = signInFailure;
    if (failure != null) {
      throw failure;
    }
    if (mfaEnabled) {
      throw TwoStepVerificationRequired(mfaChallenge);
    }
    return session;
  }

  @override
  Future<(AuthSession, MfaVerification)> verifyMfa(
    MfaChallenge challenge,
    String code,
  ) async {
    mfaVerifications.add(code);
    if (mfaChallengeSpent || challenge.token != mfaChallenge.token) {
      throw const AuthFailure(AuthFailureKind.sessionExpired);
    }
    _checkMfaCode(code, recovery: true);
    final recovery = code != mfaCode;
    mfaChallengeSpent = true;
    return (
      session,
      MfaVerification(
        recoveryCodeUsed: recovery,
        remainingRecoveryCodes: mfaRecoveryCodes.length,
      ),
    );
  }

  /// Takes [code] as the API does: the authenticator's, or one of the
  /// recovery codes where [recovery] allows it, which it spends.
  void _checkMfaCode(String code, {required bool recovery}) {
    final failure = mfaCodeFailure;
    if (failure != null) {
      throw failure;
    }
    if (mfaWrongCodes >= mfaLockAfter) {
      throw const AuthFailure(AuthFailureKind.mfaLocked);
    }
    if (code == mfaCode) {
      return;
    }
    if (recovery && mfaRecoveryCodes.contains(code)) {
      mfaRecoveryCodes = [
        for (final kept in mfaRecoveryCodes)
          if (kept != code) kept,
      ];
      return;
    }
    mfaWrongCodes++;
    throw const AuthFailure(AuthFailureKind.mfaInvalidCode);
  }

  /// Ten recovery codes, told apart by [batch] so a regenerated set differs
  /// from the one it replaces.
  static List<String> fakeRecoveryCodes(String batch) => [
    for (var i = 0; i < 10; i++) '$batch-$i$i$i$i',
  ];

  var _recoveryBatches = 0;

  @override
  Future<MfaStatus> readMfaStatus(AuthSession session) async {
    final failure = mfaStatusFailure;
    if (failure != null) {
      throw failure;
    }
    if (!mfaEnabled) {
      return MfaStatus.disabled;
    }
    return MfaStatus(
      enabled: true,
      enabledAt: mfaEnabledAt,
      remainingRecoveryCodes: mfaRecoveryCodes.length,
    );
  }

  /// The secret [startMfaEnrollment] answers.
  static const mfaSecret = 'JBSWY3DPEHPK3PXP';

  @override
  Future<MfaEnrollment> startMfaEnrollment(AuthSession session) async {
    final failure = mfaStartFailure;
    if (failure != null) {
      throw failure;
    }
    if (mfaEnabled) {
      throw const AuthFailure(AuthFailureKind.unexpected);
    }
    return const MfaEnrollment(
      secret: mfaSecret,
      otpauthUri:
          'otpauth://totp/Seed%20Tenant:member@example.com?secret=$mfaSecret',
    );
  }

  @override
  Future<List<String>> confirmMfaEnrollment(
    AuthSession session,
    String code,
  ) async {
    _checkMfaCode(code, recovery: false);
    mfaEnabled = true;
    mfaEnabledAt = DateTime.utc(2026, 11, 10, 9);
    return mfaRecoveryCodes = fakeRecoveryCodes('r${_recoveryBatches++}');
  }

  @override
  Future<List<String>> regenerateMfaRecoveryCodes(
    AuthSession session,
    String code,
  ) async {
    if (!mfaEnabled) {
      throw const AuthFailure(AuthFailureKind.unexpected);
    }
    _checkMfaCode(code, recovery: false);
    return mfaRecoveryCodes = fakeRecoveryCodes('r${_recoveryBatches++}');
  }

  @override
  Future<void> disableMfa(
    AuthSession session, {
    required String password,
    required String code,
  }) async {
    mfaDisables.add((confirmation: password, code: code));
    if (password != this.password) {
      throw const AuthFailure(AuthFailureKind.wrongPassword);
    }
    _disableMfa(code);
  }

  @override
  Future<void> disableMfaWithProvider(
    AuthSession session, {
    required ProviderCredential credential,
    required String code,
  }) async {
    mfaDisables.add((confirmation: credential, code: code));
    _disableMfa(code);
  }

  @override
  Future<void> disableMfaWithPasskey(
    AuthSession session, {
    required String credentialJson,
    required String code,
  }) async {
    mfaDisables.add((confirmation: credentialJson, code: code));
    _disableMfa(code);
  }

  void _disableMfa(String code) {
    if (!mfaEnabled) {
      throw const AuthFailure(AuthFailureKind.unexpected);
    }
    _checkMfaCode(code, recovery: true);
    mfaEnabled = false;
    mfaEnabledAt = null;
    mfaRecoveryCodes = const [];
  }

  @override
  Future<SignInProviders> readSignInProviders() async => signInProviders;

  @override
  Future<AuthSession> signInWithProvider(
    ProviderCredential credential, {
    String birthDate = '',
    List<String> agreedPageVersionIds = const [],
  }) async {
    providerSignIns.add(
      ProviderSignInCall(
        credential: credential,
        birthDate: birthDate,
        agreedPageVersionIds: agreedPageVersionIds,
      ),
    );
    await providerSignInGate?.future;
    if (providerSignInFailures.isNotEmpty) {
      throw providerSignInFailures.removeAt(0);
    }
    if (mfaEnabled) {
      throw TwoStepVerificationRequired(mfaChallenge);
    }
    return session;
  }

  /// The confirmations the steps that add or take away a way to sign in
  /// were sent with, oldest first.
  final List<StepConfirmation> stepConfirmations = [];

  /// What those steps refuse a confirmation with, as the API refuses one
  /// that does not verify, or `null` to take every one.
  AuthFailure? stepConfirmationFailure;

  void _confirm(StepConfirmation confirmation) {
    stepConfirmations.add(confirmation);
    final failure = stepConfirmationFailure;
    if (failure != null) {
      throw failure;
    }
  }

  @override
  Future<LinkedIdentities> readLinkedIdentities(AuthSession session) async {
    await identitiesGate?.future;
    final failure = identitiesFailure;
    if (failure != null) {
      throw failure;
    }
    return LinkedIdentities(
      identities: identities,
      hasPassword: hasPassword,
      hasPasskey: passkeys.isNotEmpty,
    );
  }

  @override
  Future<void> unlinkIdentity(
    AuthSession session,
    IdentityProvider provider,
    StepConfirmation confirmation,
  ) async {
    _confirm(confirmation);
    final failure = unlinkFailure;
    if (failure != null) {
      throw failure;
    }
    if (!hasPassword && passkeys.isEmpty && identities.length == 1) {
      throw const AuthFailure(AuthFailureKind.lastSignInMethod);
    }
    identities = [
      for (final identity in identities)
        if (identity.provider != provider) identity,
    ];
  }

  @override
  Future<void> linkIdentity(
    AuthSession session,
    ProviderCredential credential,
  ) async {
    linkCredentials.add(credential);
    final failure = linkFailure;
    if (failure != null) {
      throw failure;
    }
    identities = [
      ...identities,
      LinkedIdentity(
        provider: credential.provider,
        email: 'linked@${credential.provider.name}.example',
      ),
    ];
  }

  @override
  Future<String> beginPasskeySignIn() async => requestOptionsJson;

  @override
  Future<AuthSession> signInWithPasskey(String credentialJson) async {
    passkeyCredentials.add(credentialJson);
    final failure = passkeySignInFailure;
    if (failure != null) {
      throw failure;
    }
    return session;
  }

  @override
  Future<List<Passkey>> readPasskeys(AuthSession session) async {
    final failure = passkeysFailure;
    if (failure != null) {
      throw failure;
    }
    return passkeys;
  }

  @override
  Future<String> beginPasskeyRegistration(
    AuthSession session,
    StepConfirmation confirmation,
  ) async {
    _confirm(confirmation);
    final failure = beginPasskeyRegistrationFailure;
    if (failure != null) {
      throw failure;
    }
    return creationOptionsJson;
  }

  @override
  Future<Passkey> finishPasskeyRegistration(
    AuthSession session,
    String credentialJson,
  ) async {
    passkeyCredentials.add(credentialJson);
    final failure = passkeyRegistrationFailure;
    if (failure != null) {
      throw failure;
    }
    final passkey = Passkey(
      id: 'passkey-${passkeyCredentials.length}',
      name: '',
      createdAt: DateTime.utc(2026, 10, 17, 9),
    );
    passkeys = [...passkeys, passkey];
    return passkey;
  }

  @override
  Future<Passkey> renamePasskey(
    AuthSession session,
    String id,
    String name,
  ) async {
    passkeyRenames.add((id, name));
    final failure = renamePasskeyFailure;
    if (failure != null) {
      throw failure;
    }
    final index = passkeys.indexWhere((passkey) => passkey.id == id);
    if (index < 0) {
      throw const AuthFailure(AuthFailureKind.passkeyNotFound);
    }
    final old = passkeys[index];
    final renamed = Passkey(
      id: old.id,
      name: name,
      createdAt: old.createdAt,
      lastUsedAt: old.lastUsedAt,
      backedUp: old.backedUp,
    );
    passkeys = [...passkeys]..[index] = renamed;
    return renamed;
  }

  @override
  Future<String> beginPasskeyConfirmation(AuthSession session) async {
    if (passkeys.isEmpty) {
      throw const AuthFailure(AuthFailureKind.passkeyNotFound);
    }
    return confirmationOptionsJson;
  }

  @override
  Future<void> deletePasskey(
    AuthSession session,
    String id,
    StepConfirmation confirmation,
  ) async {
    _confirm(confirmation);
    if (!hasPassword && identities.isEmpty && passkeys.length == 1) {
      throw const AuthFailure(AuthFailureKind.lastSignInMethod);
    }
    passkeys = [
      for (final passkey in passkeys)
        if (passkey.id != id) passkey,
    ];
    passkeysFailure = passkeysFailureAfterRemoval ?? passkeysFailure;
  }

  @override
  Future<void> signUp({
    required String name,
    required String email,
    required String password,
    String birthDate = '',
    List<String> agreedPageVersionIds = const [],
  }) async {
    lastSignUp = SignUpCall(
      name: name,
      email: email,
      password: password,
      birthDate: birthDate,
      agreedPageVersionIds: agreedPageVersionIds,
    );
    final failure = signUpFailure;
    if (failure != null) {
      throw failure;
    }
  }

  @override
  Future<void> verifyEmail(String token) async {
    final failure = verifyEmailFailure;
    if (failure != null) {
      throw failure;
    }
    if (!verificationTokens.contains(token)) {
      throw const AuthFailure(AuthFailureKind.linkInvalid);
    }
  }

  @override
  Future<void> requestEmailVerification(String email) async {
    requestedVerifications.add(email);
    final failure = requestVerificationFailure;
    if (failure != null) {
      throw failure;
    }
  }

  @override
  Future<void> requestPasswordReset(String email) async {
    requestedPasswordResets.add(email);
    final failure = requestResetFailure;
    if (failure != null) {
      throw failure;
    }
  }

  @override
  Future<void> confirmPasswordReset({
    required String token,
    required String newPassword,
  }) async {
    final failure = confirmResetFailure;
    if (failure != null) {
      throw failure;
    }
    if (!resetTokens.contains(token)) {
      throw const AuthFailure(AuthFailureKind.linkInvalid);
    }
    resetPassword = newPassword;
    refreshFailure = refreshFailureAfterReset ?? refreshFailure;
  }

  @override
  Future<SignUpRequirements> readSignUpRequirements({
    required String locale,
  }) async {
    signUpRequirementsLocales.add(locale);
    final failure = birthDateFailure;
    if (failure != null) {
      throw failure;
    }
    return SignUpRequirements(
      ageVerification: verification,
      termsPage: termsPage,
      privacyPage: privacyPage,
    );
  }

  @override
  Future<TenantLegalPages> readTenantLegalPages({
    required String locale,
  }) async {
    tenantLegalPagesLocales.add(locale);
    final failure = tenantLegalPagesFailure;
    if (failure != null) {
      throw failure;
    }
    return TenantLegalPages(termsPage: termsPage, privacyPage: privacyPage);
  }

  @override
  Future<List<LegalPage>> readOwedLegalPages(
    AuthSession session, {
    required String locale,
  }) async {
    owedLegalPagesLocales.add(locale);
    final owed = owedLegalPages;
    await owedLegalPagesGate?.future;
    final failure = legalPageAgreementFailure;
    if (failure != null) {
      throw failure;
    }
    return owed;
  }

  @override
  Future<List<LegalPage>> agreeToLegalPages(
    AuthSession session, {
    required List<String> agreedPageVersionIds,
    required String locale,
  }) async {
    legalPageAgreements.add(agreedPageVersionIds);
    await agreeToLegalPagesGate?.future;
    final failure = legalPageAgreementFailure;
    if (failure != null) {
      throw failure;
    }
    owedLegalPages = [
      for (final page in owedLegalPages)
        if (!agreedPageVersionIds.contains(page.versionId)) page,
    ];
    return owedLegalPages;
  }

  @override
  Future<AuthSession> refresh(AuthSession session) async {
    refreshCount++;
    await refreshGate?.future;
    final failure = refreshFailure;
    if (failure != null) {
      throw failure;
    }
    return session.withUser(
      userPublicId: this.session.userPublicId,
      userName: this.session.userName,
      userIconUrl: this.session.userIconUrl,
      userIconPresetId: this.session.userIconPresetId,
    );
  }

  @override
  Future<ReaderAge> readReaderAge(AuthSession session) async {
    final failure = birthDateFailure;
    if (failure != null) {
      throw failure;
    }
    return ReaderAge(
      birthDate: birthDate,
      timeZone: timeZone,
      verification: verification,
    );
  }

  @override
  Future<String> readEmail(AuthSession session) async {
    await emailGate?.future;
    final failure = emailFailure;
    if (failure != null) {
      throw failure;
    }
    return email;
  }

  @override
  Future<NotificationSettings> readNotificationSettings(
    AuthSession session,
  ) async {
    final failure = notificationSettingsFailure;
    if (failure != null) {
      throw failure;
    }
    return notificationSettings;
  }

  @override
  Future<NotificationSettings> updateNotificationSettings(
    AuthSession session, {
    required NotificationSettings current,
    Map<NotificationCell, bool> cells = const {},
  }) async {
    notificationSettingsUpdates.add((current: current, cells: cells));
    await updateNotificationSettingsGate?.future;
    final failure = updateNotificationSettingsFailure;
    if (failure != null) {
      throw failure;
    }
    return notificationSettings = notificationSettings.copyWith(cells: cells);
  }

  @override
  Future<String> recordBirthDate(
    AuthSession session,
    DateTime birthDate,
  ) async {
    final failure = recordFailure;
    if (failure != null) {
      throw failure;
    }
    if (this.birthDate.isNotEmpty) {
      throw const AuthFailure(AuthFailureKind.birthDateAlreadySet);
    }
    this.birthDate = formatBirthDate(birthDate);
    return this.birthDate;
  }

  @override
  Future<AuthSession> updateName(AuthSession session, String name) async {
    renames.add(name);
    await renameGate?.future;
    final failure = accountFailure;
    if (failure != null) {
      throw failure;
    }
    this.session = this.session.withUser(
      userPublicId: this.session.userPublicId,
      userName: name,
      userIconUrl: this.session.userIconUrl,
      userIconPresetId: this.session.userIconPresetId,
    );
    return session.withUser(
      userPublicId: session.userPublicId,
      userName: name,
      userIconUrl: session.userIconUrl,
      userIconPresetId: session.userIconPresetId,
    );
  }

  @override
  Future<AuthSession> uploadIcon(
    AuthSession session,
    AccountIconUpload upload,
  ) async {
    iconUploads.add(upload);
    return _changeIcon(session, uploadedIconUrl(iconUploads.length));
  }

  @override
  Future<AuthSession> selectIcon(AuthSession session, String presetId) async {
    iconSelections.add(presetId);
    return _changeIcon(session, presetIconUrl(presetId), presetId: presetId);
  }

  @override
  Future<AuthSession> removeIcon(AuthSession session) async {
    iconRemovals++;
    return _changeIcon(session, null);
  }

  @override
  Future<ReaderIconChoice> readIconChoice() async {
    iconChoiceReads++;
    final failure = iconChoiceFailure;
    if (failure != null) {
      throw failure;
    }
    return iconChoice;
  }

  Future<AuthSession> _changeIcon(
    AuthSession session,
    Uri? iconUrl, {
    String? presetId,
  }) async {
    await iconGate?.future;
    final failure = iconFailure;
    if (failure != null) {
      throw failure;
    }
    this.session = this.session.withUser(
      userPublicId: this.session.userPublicId,
      userName: this.session.userName,
      userIconUrl: iconUrl,
      userIconPresetId: presetId,
    );
    return session.withUser(
      userPublicId: session.userPublicId,
      userName: session.userName,
      userIconUrl: iconUrl,
      userIconPresetId: presetId,
    );
  }

  @override
  Future<AuthSession> changePassword(
    AuthSession session, {
    required String currentPassword,
    required String newPassword,
  }) async {
    await changePasswordGate?.future;
    final failure = accountFailure;
    if (failure != null) {
      throw failure;
    }
    if (currentPassword != password) {
      throw const AuthFailure(AuthFailureKind.wrongPassword);
    }
    if (newPassword == currentPassword) {
      throw const AuthFailure(AuthFailureKind.invalidInput);
    }
    password = newPassword;
    return session.withAccessToken(changedAccessToken);
  }

  @override
  Future<void> requestEmailChange(
    AuthSession session, {
    required String currentEmail,
    required String newEmail,
    required String currentPassword,
  }) async {
    emailChanges.add(
      EmailChangeCall(
        currentEmail: currentEmail,
        newEmail: newEmail,
        currentPassword: currentPassword,
      ),
    );
    final failure = accountFailure;
    if (failure != null) {
      throw failure;
    }
    if (currentEmail != email) {
      throw const AuthFailure(AuthFailureKind.invalidInput);
    }
    if (currentPassword != password) {
      throw const AuthFailure(AuthFailureKind.wrongPassword);
    }
  }

  @override
  Future<void> requestEmailChangeWithProvider(
    AuthSession session, {
    required String currentEmail,
    required String newEmail,
    required ProviderCredential credential,
  }) async {
    emailChanges.add(
      EmailChangeCall(
        currentEmail: currentEmail,
        newEmail: newEmail,
        credential: credential,
      ),
    );
    final failure = accountFailure;
    if (failure != null) {
      throw failure;
    }
    if (currentEmail != email ||
        !identities.any((linked) => linked.provider == credential.provider)) {
      throw const AuthFailure(AuthFailureKind.invalidInput);
    }
  }

  @override
  Future<void> requestEmailChangeWithPasskey(
    AuthSession session, {
    required String currentEmail,
    required String newEmail,
    required String credentialJson,
  }) async {
    emailChanges.add(
      EmailChangeCall(
        currentEmail: currentEmail,
        newEmail: newEmail,
        passkeyCredentialJson: credentialJson,
      ),
    );
    final failure = accountFailure;
    if (failure != null) {
      throw failure;
    }
    if (currentEmail != email) {
      throw const AuthFailure(AuthFailureKind.invalidInput);
    }
  }

  @override
  Future<EmailChangeProgress> confirmEmailChange(String token) async {
    final failure = confirmEmailChangeFailure;
    if (failure != null) {
      throw failure;
    }
    final progress = emailChangeTokens[token];
    if (progress == null) {
      throw const AuthFailure(AuthFailureKind.linkInvalid);
    }
    return progress;
  }

  @override
  Future<DataExport?> readDataExport(AuthSession session) async {
    dataExportReads++;
    final failure = dataExportReadFailure;
    if (failure != null) {
      throw failure;
    }
    return dataExport;
  }

  @override
  Future<DataExport> requestDataExport(AuthSession session) async {
    dataExportRequests++;
    final failure = dataExportRequestFailure;
    if (failure != null) {
      throw failure;
    }
    const pending = DataExport(state: DataExportState.pending);
    dataExport = pending;
    return pending;
  }

  @override
  Stream<List<int>> downloadDataExport(AuthSession session) async* {
    final failure = dataExportDownloadFailure;
    if (failure != null) {
      throw failure;
    }
    if (dataExport?.state != DataExportState.ready) {
      throw const AuthFailure(AuthFailureKind.dataExportGone);
    }
    for (final piece in dataExportArchive) {
      yield piece;
    }
  }

  @override
  Future<void> deleteAccount(
    AuthSession session, {
    required String password,
  }) async {
    final failure = accountFailure;
    if (failure != null) {
      throw failure;
    }
    if (password != this.password) {
      throw const AuthFailure(AuthFailureKind.wrongPassword);
    }
    deleted = true;
    refreshFailure = const AuthFailure(AuthFailureKind.sessionExpired);
  }

  @override
  Future<void> deleteAccountWithProvider(
    AuthSession session,
    ProviderCredential credential,
  ) async {
    deletionCredentials.add(credential);
    final failure = accountFailure;
    if (failure != null) {
      throw failure;
    }
    deleted = true;
    refreshFailure = const AuthFailure(AuthFailureKind.sessionExpired);
  }

  @override
  Future<void> deleteAccountWithPasskey(
    AuthSession session,
    String credentialJson,
  ) async {
    deletionPasskeyCredentials.add(credentialJson);
    final failure = accountFailure;
    if (failure != null) {
      throw failure;
    }
    deleted = true;
    refreshFailure = const AuthFailure(AuthFailureKind.sessionExpired);
  }

  @override
  Future<void> signOut(AuthSession session) async {
    signedOut.add(session.accessToken);
    await signOutGate?.future;
    final failure = signOutFailure;
    if (failure != null) {
      throw failure;
    }
  }
}

/// One call to [FakeAuthRepository.signInWithProvider].
class ProviderSignInCall {
  const ProviderSignInCall({
    required this.credential,
    required this.birthDate,
    required this.agreedPageVersionIds,
  });

  final ProviderCredential credential;
  final String birthDate;
  final List<String> agreedPageVersionIds;
}

/// [ProviderSignIn] that offers what a test sets and signs in at once,
/// standing in for the provider's own sheet.
class FakeProviderSignIn implements ProviderSignIn {
  FakeProviderSignIn({this.providers = IdentityProvider.values});

  /// What [offered] answers whatever the tenant enables, so a test does not
  /// depend on the platform it runs on.
  List<IdentityProvider> providers;

  /// Thrown by [signIn] in place of a credential: the reader closing the
  /// sheet, or the provider failing.
  Exception? failure;

  /// The providers [signIn] has been asked for, in order.
  final requested = <IdentityProvider>[];

  /// Thrown by [offered] in place of [providers], standing in for a device
  /// that cannot say which app it is.
  Exception? offeredFailure;

  @override
  Future<List<IdentityProvider>> offered(SignInProviders providers) async {
    final failure = offeredFailure;
    if (failure != null) {
      throw failure;
    }
    return this.providers;
  }

  @override
  Future<ProviderCredential> signIn(
    IdentityProvider provider,
    SignInProviders providers,
  ) async {
    requested.add(provider);
    final failure = this.failure;
    if (failure != null) {
      throw failure;
    }
    return credentialFor(provider, requested.length);
  }

  /// The credential the [count]th sign-in with [provider] answers with.
  static ProviderCredential credentialFor(
    IdentityProvider provider,
    int count,
  ) => ProviderCredential(
    provider: provider,
    idToken: '${provider.name}-id-token-$count',
    nonce: '${provider.name}-nonce-$count',
  );
}

/// [PasskeyAuthenticator] that offers what a test sets and answers at once,
/// standing in for the system's passkey sheet.
class FakePasskeyAuthenticator implements PasskeyAuthenticator {
  FakePasskeyAuthenticator({this.available = true});

  /// What [offered] answers whatever the tenant names, so a test does not
  /// depend on the platform it runs on.
  bool available;

  /// Thrown by [register] and [authenticate] in place of a credential: the
  /// reader closing the sheet, or the authenticator failing.
  Exception? failure;

  /// The options [register] and [authenticate] were handed, in order.
  final registered = <String>[];
  final authenticated = <String>[];

  /// Thrown by [offered] in place of [available], standing in for a device
  /// that cannot say whether it makes passkeys.
  Exception? offeredFailure;

  /// The credential the [count]th ceremony answers with.
  static String credentialFor(String ceremony, int count) =>
      '{"id":"$ceremony-$count"}';

  @override
  Future<bool> offered(SignInProviders providers) async {
    final failure = offeredFailure;
    if (failure != null) {
      throw failure;
    }
    return available;
  }

  @override
  Future<String> register(String creationOptionsJson) async {
    registered.add(creationOptionsJson);
    final failure = this.failure;
    if (failure != null) {
      throw failure;
    }
    return credentialFor('created', registered.length);
  }

  @override
  Future<String> authenticate(String requestOptionsJson) async {
    authenticated.add(requestOptionsJson);
    final failure = this.failure;
    if (failure != null) {
      throw failure;
    }
    return credentialFor('asserted', authenticated.length);
  }
}

/// One call to [FakeAuthRepository.requestEmailChange],
/// [FakeAuthRepository.requestEmailChangeWithProvider], or
/// [FakeAuthRepository.requestEmailChangeWithPasskey].
class EmailChangeCall {
  const EmailChangeCall({
    required this.currentEmail,
    required this.newEmail,
    this.currentPassword = '',
    this.credential,
    this.passkeyCredentialJson = '',
  });

  final String currentEmail;
  final String newEmail;
  final String currentPassword;

  /// The fresh sign-in an account without a password confirmed with.
  final ProviderCredential? credential;

  /// The passkey assertion an account without a password confirmed with.
  final String passkeyCredentialJson;
}

/// One call to [FakeAuthRepository.signUp], so a test can assert on what the
/// form sent rather than only on what the screen did next.
class SignUpCall {
  const SignUpCall({
    required this.name,
    required this.email,
    required this.password,
    required this.birthDate,
    required this.agreedPageVersionIds,
  });

  final String name;
  final String email;
  final String password;

  /// `YYYY-MM-DD`, empty from a form that did not ask.
  final String birthDate;

  /// The page versions the reader agreed to, empty from a form that did not
  /// ask.
  final List<String> agreedPageVersionIds;
}

const fakeSession = AuthSession(
  accessToken: 'fake-access-token',
  userPublicId: 'SeedMMBRAAA1',
  userName: 'Sample Member',
);

/// An [AuthController] over the fakes, signed out unless [session] is given.
AuthController fakeAuthController({
  AuthSession? session,
  AuthSession? storedSession,
  FakeAuthRepository? repository,
  InMemorySessionStore? store,
  String birthDate = '',
  AuthFailure? birthDateFailure,
  Map<String, String> imageRequestHeaders = const {},
}) {
  return AuthController(
    repository:
        repository ??
        FakeAuthRepository(
          birthDate: birthDate,
          birthDateFailure: birthDateFailure,
        ),
    store: store ?? InMemorySessionStore(session: storedSession),
    session: session,
    imageRequestHeaders: imageRequestHeaders,
  );
}
