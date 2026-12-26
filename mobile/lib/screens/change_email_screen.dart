import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:publira/auth/account_confirmation.dart';
import 'package:publira/auth/account_confirmation_form.dart';
import 'package:publira/auth/auth_failure.dart';
import 'package:publira/auth/auth_failure_copy.dart';
import 'package:publira/auth/auth_scope.dart';
import 'package:publira/auth/identity_provider.dart';
import 'package:publira/auth/passkey.dart';
import 'package:publira/auth/provider_sign_in.dart';
import 'package:publira/auth/signed_out_notice.dart';
import 'package:publira/forms/email_input.dart';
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

  late Future<_Account?> _account;
  var _started = false;
  var _submitting = false;
  var _requested = false;
  ConfirmationFailure? _failure;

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

  /// Asks for the links with [method] and ends on their having gone out, or
  /// keeps the form and says why they have not.
  Future<void> _submit(String currentEmail, ConfirmationMethod method) async {
    if (_submitting || !(_formKey.currentState?.validate() ?? false)) {
      return;
    }
    final auth = AuthScope.of(context);
    final newEmail = _newEmailController.text.trim();
    setState(() {
      _submitting = true;
      _failure = null;
    });
    final result = await method.send(
      withPassword: (password) => auth.requestEmailChange(
        currentEmail: currentEmail,
        newEmail: newEmail,
        currentPassword: password,
      ),
      withPasskey: (authenticator) => auth.requestEmailChangeWithPasskey(
        currentEmail: currentEmail,
        newEmail: newEmail,
        authenticator: authenticator,
      ),
      withProvider: (credential) => auth.requestEmailChangeWithProvider(
        currentEmail: currentEmail,
        newEmail: newEmail,
        credential: credential,
      ),
    );
    if (!mounted) {
      return;
    }
    setState(() {
      _submitting = false;
      _failure = result is ConfirmationFailure ? result : null;
      _requested = result is ConfirmationAccepted;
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
    final confirmation = account.confirmation;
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
            textInputAction: confirmation.providers == null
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
          AccountConfirmationForm(
            confirmation: confirmation,
            busy: _submitting,
            passwordKey: const ValueKey('change-email-password'),
            passwordLabel: messages.changeEmailPasswordLabel,
            submitKey: const ValueKey('change-email-submit'),
            submitLabel: messages.changeEmailSubmit,
            signInKeyPrefix: 'change-email-with-',
            passkeyLabel: messages.changeEmailWithPasskey,
            providerLabel: (provider) => switch (provider) {
              IdentityProvider.apple => messages.changeEmailWithApple,
              IdentityProvider.google => messages.changeEmailWithGoogle,
              IdentityProvider.microsoft => messages.changeEmailWithMicrosoft,
            },
            signInNote: AutospacedText(switch ((
              confirmation.passkey,
              confirmation.linked.isNotEmpty,
            )) {
              (true, true) => messages.changeEmailConfirmWithPasskeyOrProvider,
              (true, false) => messages.changeEmailConfirmWithPasskey,
              (false, true) => messages.changeEmailConfirmWithProvider,
              (false, false) => messages.changeEmailNoProvider,
            }, key: const ValueKey('change-email-provider-note')),
            onChosen: (method) => unawaited(_submit(currentEmail, method)),
          ),
        ],
      ),
    );
  }

  String _failureCopy(AppMessages messages, ConfirmationFailure failure) {
    return switch (failure) {
      ConfirmationRefused(:final refusal) => refusal.copy(messages),
      ConfirmationFailed(:final kind) => switch (kind) {
        AuthFailureKind.emailRefused => messages.authEmailRefused,
        AuthFailureKind.emailDisposableDomain =>
          messages.authEmailDisposableDomain,
        _ => authFailureCopy(messages, kind, messages.changeEmailFailed),
      },
    };
  }
}
