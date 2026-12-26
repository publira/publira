import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:publira/auth/account_confirmation.dart';
import 'package:publira/auth/auth_controller.dart';
import 'package:publira/auth/auth_failure.dart';
import 'package:publira/auth/auth_failure_copy.dart';
import 'package:publira/auth/auth_scope.dart';
import 'package:publira/auth/identity_provider.dart';
import 'package:publira/auth/passkey.dart';
import 'package:publira/auth/provider_sign_in.dart';
import 'package:publira/auth/signed_out_notice.dart';
import 'package:publira/forms/email_input.dart';
import 'package:publira/forms/password_field.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/layout/window_width.dart';
import 'package:publira/typography/autospaced_text.dart';

/// Asks to move the signed-in account to another address through
/// `AuthService/RequestEmailChange`.
///
/// The request is confirmed with the account's password, or, for an account
/// without one, with one of its passkeys or a fresh sign-in to a provider
/// linked to it. The API mails a link to the current address and one to the
/// new one, and the account keeps the current address until both have been
/// opened, so the screen ends on saying so rather than on a changed address.
class ChangeEmailScreen extends StatefulWidget {
  const ChangeEmailScreen({super.key});

  @override
  State<ChangeEmailScreen> createState() => _ChangeEmailScreenState();
}

/// The address the account holds and how it confirms the change, read when
/// the screen opens: the session carries neither, and the API asks for the
/// address back.
typedef _Account = ({String email, AccountConfirmation confirmation});

class _ChangeEmailScreenState extends State<ChangeEmailScreen> {
  final _formKey = GlobalKey<FormState>();
  final _newEmailController = TextEditingController();
  final _passwordController = TextEditingController();

  late Future<_Account?> _account;
  var _started = false;
  var _submitting = false;
  var _requested = false;
  ScreenFailure<_Failure>? _failure;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_started) {
      return;
    }
    _started = true;
    _account = _read();
  }

  @override
  void dispose() {
    _newEmailController.dispose();
    _passwordController.dispose();
    super.dispose();
  }

  /// The account the form is for, or `null` when nobody is signed in.
  Future<_Account?> _read() async {
    final auth = AuthScope.of(context);
    if (!auth.isSignedIn) {
      return null;
    }
    final (email, confirmation) = await (
      auth.readEmail(),
      AccountConfirmation.read(
        auth,
        ProviderSignInScope.maybeOf(context),
        PasskeyAuthenticatorScope.maybeOf(context),
      ),
    ).wait;
    return (email: email, confirmation: confirmation);
  }

  void _reload() {
    setState(() {
      _account = _read();
    });
  }

  Future<void> _submit(String currentEmail) async {
    if (_submitting || !(_formKey.currentState?.validate() ?? false)) {
      return;
    }
    final newEmail = _newEmailController.text.trim();
    final password = _passwordController.text;
    await _request(
      (auth) => auth.requestEmailChange(
        currentEmail: currentEmail,
        newEmail: newEmail,
        currentPassword: password,
      ),
    );
  }

  Future<void> _submitWithProvider(
    String currentEmail,
    IdentityProvider provider,
    SignInProviders providers,
  ) async {
    final signIn = ProviderSignInScope.maybeOf(context);
    if (_submitting ||
        signIn == null ||
        !(_formKey.currentState?.validate() ?? false)) {
      return;
    }
    final newEmail = _newEmailController.text.trim();
    await _request((auth) async {
      final ProviderCredential credential;
      try {
        credential = await signIn.signIn(provider, providers);
      } on ProviderSignInCancelled {
        throw const _Cancelled();
      } on ProviderSignInFailure {
        throw const AuthFailure(AuthFailureKind.unexpected);
      }
      await auth.requestEmailChangeWithProvider(
        currentEmail: currentEmail,
        newEmail: newEmail,
        credential: credential,
      );
    });
  }

  /// Confirms with whichever of the reader's passkeys they pick in the
  /// system's sheet. A closed sheet is said so, because the system answers
  /// one that timed out the same way and the reader may not have closed it.
  Future<void> _submitWithPasskey(String currentEmail) async {
    final passkeys = PasskeyAuthenticatorScope.maybeOf(context);
    if (_submitting ||
        passkeys == null ||
        !(_formKey.currentState?.validate() ?? false)) {
      return;
    }
    final newEmail = _newEmailController.text.trim();
    await _request((auth) async {
      try {
        await auth.requestEmailChangeWithPasskey(
          currentEmail: currentEmail,
          newEmail: newEmail,
          authenticator: passkeys,
        );
      } on PasskeyCancelled {
        throw const _Refused(_Failure.passkeyCancelled);
      } on PasskeyFailure {
        throw const _Refused(_Failure.passkeyFailed);
      } on AuthFailure catch (error) {
        throw switch (error.kind) {
          AuthFailureKind.passkeyNotFound => const _Refused(
            _Failure.passkeyNone,
          ),
          AuthFailureKind.passkeyRefused => const _Refused(
            _Failure.passkeyFailed,
          ),
          _ => error,
        };
      }
    });
  }

  /// Runs [request] and ends on the links having gone out, or keeps the form
  /// and says why they have not.
  Future<void> _request(
    Future<void> Function(AuthController auth) request,
  ) async {
    final auth = AuthScope.of(context);
    setState(() {
      _submitting = true;
      _failure = null;
    });
    ScreenFailure<_Failure>? failure;
    var cancelled = false;
    try {
      await request(auth);
    } on _Cancelled {
      cancelled = true;
    } on _Refused catch (refused) {
      failure = (kind: AuthFailureKind.unexpected, reason: refused.failure);
    } on AuthFailure catch (error) {
      failure = (
        kind: error.kind,
        reason: switch (error.kind) {
          AuthFailureKind.wrongPassword => _Failure.wrongPassword,
          AuthFailureKind.emailRefused => _Failure.emailRefused,
          AuthFailureKind.emailDisposableDomain =>
            _Failure.emailDisposableDomain,
          _ => _Failure.failed,
        },
      );
    } on Exception {
      failure = (kind: AuthFailureKind.unexpected, reason: _Failure.failed);
    }
    if (!mounted) {
      return;
    }
    setState(() {
      _submitting = false;
      _failure = failure;
      _requested = failure == null && !cancelled;
    });
  }

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    final signedIn = AuthScope.of(context).isSignedIn;
    return Scaffold(
      appBar: AppBar(title: AutospacedText(messages.changeEmailTitle)),
      body: SafeArea(
        child: !signedIn && !_requested
            ? const SignedOutNotice()
            : SingleChildScrollView(
                padding: const EdgeInsets.all(24),
                child: ReadableWidth(
                  child: FutureBuilder<_Account?>(
                    future: _account,
                    builder: (context, snapshot) {
                      if (snapshot.connectionState != ConnectionState.done) {
                        return const Center(
                          key: ValueKey('change-email-loading'),
                          child: CircularProgressIndicator(),
                        );
                      }
                      final account = snapshot.data;
                      if (snapshot.hasError || account == null) {
                        return _loadFailed(messages);
                      }
                      if (_requested) {
                        return AutospacedText(
                          messages.changeEmailRequested,
                          key: const ValueKey('change-email-requested'),
                        );
                      }
                      return _form(messages, account);
                    },
                  ),
                ),
              ),
      ),
    );
  }

  Widget _loadFailed(AppMessages messages) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        AutospacedText(
          messages.changeEmailLoadFailed,
          key: const ValueKey('change-email-load-error'),
          style: TextStyle(color: Theme.of(context).colorScheme.error),
        ),
        const SizedBox(height: 16),
        FilledButton(
          key: const ValueKey('change-email-reload'),
          onPressed: _reload,
          child: AutospacedText(messages.commonRetry),
        ),
      ],
    );
  }

  Widget _form(AppMessages messages, _Account account) {
    final failure = _failure;
    final currentEmail = account.email;
    final providers = account.confirmation.providers;
    return Form(
      key: _formKey,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (failure != null) ...[
            AutospacedText(
              _failureCopy(messages, failure),
              key: const ValueKey('change-email-error'),
              style: TextStyle(color: Theme.of(context).colorScheme.error),
            ),
            const SizedBox(height: 16),
          ],
          InputDecorator(
            decoration: InputDecoration(
              label: AutospacedText(messages.changeEmailCurrentLabel),
              border: const OutlineInputBorder(),
            ),
            child: AutospacedText(
              currentEmail,
              key: const ValueKey('change-email-current'),
            ),
          ),
          const SizedBox(height: 16),
          TextFormField(
            key: const ValueKey('change-email-new'),
            controller: _newEmailController,
            decoration: InputDecoration(
              label: AutospacedText(messages.changeEmailNewLabel),
              border: const OutlineInputBorder(),
            ),
            keyboardType: TextInputType.emailAddress,
            autocorrect: false,
            autofillHints: const [AutofillHints.email],
            textInputAction: providers == null
                ? TextInputAction.next
                : TextInputAction.done,
            errorBuilder: (context, error) => AutospacedText(error),
            validator: (value) {
              final email = value ?? '';
              final invalid = validateAuthEmail(messages, email);
              if (invalid != null) {
                return invalid;
              }
              // The API compares addresses without regard to case, and
              // refuses the one the account already holds.
              if (email.trim().toLowerCase() == currentEmail.toLowerCase()) {
                return messages.changeEmailSameEmail;
              }
              return null;
            },
          ),
          const SizedBox(height: 16),
          if (providers == null)
            ..._passwordConfirmation(messages, currentEmail)
          else
            ..._signInConfirmation(
              messages,
              currentEmail,
              providers,
              account.confirmation.linked,
              account.confirmation.passkey,
            ),
        ],
      ),
    );
  }

  List<Widget> _passwordConfirmation(
    AppMessages messages,
    String currentEmail,
  ) {
    return [
      PasswordField(
        key: const ValueKey('change-email-password'),
        controller: _passwordController,
        label: messages.changeEmailPasswordLabel,
        autofillHints: const [AutofillHints.password],
        textInputAction: TextInputAction.done,
        validator: (value) =>
            (value ?? '').trim().isEmpty ? messages.authPasswordRequired : null,
        onFieldSubmitted: (_) => unawaited(_submit(currentEmail)),
      ),
      const SizedBox(height: 24),
      FilledButton(
        key: const ValueKey('change-email-submit'),
        onPressed: _submitting ? null : () => unawaited(_submit(currentEmail)),
        child: _submitting
            ? const SizedBox.square(
                dimension: 20,
                child: CircularProgressIndicator(strokeWidth: 2),
              )
            : AutospacedText(messages.changeEmailSubmit),
      ),
    ];
  }

  List<Widget> _signInConfirmation(
    AppMessages messages,
    String currentEmail,
    SignInProviders providers,
    List<IdentityProvider> linked,
    bool passkey,
  ) {
    return [
      AutospacedText(switch ((passkey, linked.isNotEmpty)) {
        (true, true) => messages.changeEmailConfirmWithPasskeyOrProvider,
        (true, false) => messages.changeEmailConfirmWithPasskey,
        (false, true) => messages.changeEmailConfirmWithProvider,
        (false, false) => messages.changeEmailNoProvider,
      }, key: const ValueKey('change-email-provider-note')),
      if (passkey) ...[
        const SizedBox(height: 16),
        FilledButton(
          key: const ValueKey('change-email-with-passkey'),
          onPressed: _submitting
              ? null
              : () => unawaited(_submitWithPasskey(currentEmail)),
          child: AutospacedText(messages.changeEmailWithPasskey),
        ),
      ],
      for (final provider in linked) ...[
        const SizedBox(height: 16),
        FilledButton(
          key: ValueKey('change-email-with-${provider.name}'),
          onPressed: _submitting
              ? null
              : () => unawaited(
                  _submitWithProvider(currentEmail, provider, providers),
                ),
          child: AutospacedText(switch (provider) {
            IdentityProvider.apple => messages.changeEmailWithApple,
            IdentityProvider.google => messages.changeEmailWithGoogle,
            IdentityProvider.microsoft => messages.changeEmailWithMicrosoft,
          }),
        ),
      ],
    ];
  }

  String _failureCopy(AppMessages messages, ScreenFailure<_Failure> failure) {
    return authFailureCopy(messages, failure.kind, switch (failure.reason) {
      _Failure.wrongPassword => messages.stepConfirmationWrongPassword,
      _Failure.emailRefused => messages.authEmailRefused,
      _Failure.emailDisposableDomain => messages.authEmailDisposableDomain,
      _Failure.passkeyCancelled => messages.passkeysConfirmCancelled,
      _Failure.passkeyFailed => messages.passkeysConfirmFailed,
      _Failure.passkeyNone => messages.passkeysConfirmNone,
      _Failure.failed => messages.changeEmailFailed,
    });
  }
}

/// Why the links did not go out, which the form says above its fields.
enum _Failure {
  failed,
  wrongPassword,

  /// The tenant does not accept the new address.
  emailRefused,

  /// The tenant does not accept addresses from disposable email services, and
  /// the new address is one.
  emailDisposableDomain,

  /// The reader closed the passkey sheet, or let it time out.
  passkeyCancelled,

  /// The device could not use the passkey, or the API did not take it.
  passkeyFailed,

  /// The account holds no passkey any more.
  passkeyNone,
}

/// The reader closed the provider's sheet, which leaves the form as it was.
class _Cancelled implements Exception {
  const _Cancelled();
}

/// A passkey confirmation that did not go through, for the reason [failure]
/// names.
class _Refused implements Exception {
  const _Refused(this.failure);

  final _Failure failure;
}
