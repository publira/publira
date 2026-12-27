import 'package:material_ui/material_ui.dart';
import 'package:publira/auth/account_confirmation.dart';
import 'package:publira/auth/auth_failure.dart';
import 'package:publira/auth/identity_provider.dart';
import 'package:publira/auth/passkey.dart';
import 'package:publira/auth/provider_sign_in.dart';
import 'package:publira/forms/password_field.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/typography/autospaced_text.dart';

/// The way to confirm a step the reader chose on an
/// [AccountConfirmationForm], with what it takes to go through with it.
sealed class ConfirmationMethod {
  const ConfirmationMethod();

  /// Asks for what this method confirms with, sends the step with the one of
  /// the callbacks that takes it, and returns how that went.
  Future<ConfirmationResult> send({
    required Future<void> Function(String password) withPassword,
    required Future<void> Function(PasskeyAuthenticator authenticator)
    withPasskey,
    required Future<void> Function(ProviderCredential credential) withProvider,
  }) async {
    try {
      switch (this) {
        case _PasswordMethod(:final password):
          await withPassword(password);
        case _PasskeyMethod(:final authenticator):
          await withPasskey(authenticator);
        case _ProviderMethod(:final signIn, :final provider, :final providers):
          await withProvider(await signIn.signIn(provider, providers));
      }
      return const ConfirmationAccepted();
    } on ProviderSignInCancelled {
      return const ConfirmationCancelled();
    } on ProviderSignInFailure {
      return const ConfirmationRefused(ConfirmationRefusal.unconfirmed);
    } on PasskeyCancelled {
      return const ConfirmationRefused(ConfirmationRefusal.passkeyCancelled);
    } on PasskeyFailure {
      return const ConfirmationRefused(ConfirmationRefusal.passkeyFailed);
    } on AuthFailure catch (error) {
      return switch (error.kind) {
        AuthFailureKind.wrongPassword => const ConfirmationRefused(
          ConfirmationRefusal.wrongPassword,
        ),
        AuthFailureKind.passkeyNotFound => const ConfirmationRefused(
          ConfirmationRefusal.passkeyNone,
        ),
        AuthFailureKind.passkeyRefused => const ConfirmationRefused(
          ConfirmationRefusal.passkeyFailed,
        ),
        final kind => ConfirmationFailed(kind),
      };
    } on Exception {
      return const ConfirmationFailed(AuthFailureKind.unexpected);
    }
  }
}

final class _PasswordMethod extends ConfirmationMethod {
  const _PasswordMethod(this.password);

  final String password;
}

final class _PasskeyMethod extends ConfirmationMethod {
  const _PasskeyMethod(this.authenticator);

  final PasskeyAuthenticator authenticator;
}

final class _ProviderMethod extends ConfirmationMethod {
  const _ProviderMethod(this.signIn, this.provider, this.providers);

  final ProviderSignIn signIn;
  final IdentityProvider provider;
  final SignInProviders providers;
}

/// How a step sent with a [ConfirmationMethod] went.
sealed class ConfirmationResult {
  const ConfirmationResult();
}

/// The step went through.
final class ConfirmationAccepted extends ConfirmationResult {
  const ConfirmationAccepted();
}

/// The reader closed the provider's sheet, which leaves the form as it was
/// and needs no word.
final class ConfirmationCancelled extends ConfirmationResult {
  const ConfirmationCancelled();
}

/// The step did not go through, which the screen says why.
sealed class ConfirmationFailure extends ConfirmationResult {
  const ConfirmationFailure();
}

/// The reader was not confirmed, for the reason [refusal] names.
final class ConfirmationRefused extends ConfirmationFailure {
  const ConfirmationRefused(this.refusal);

  final ConfirmationRefusal refusal;
}

/// The step failed as [kind] for a reason of its own, which the screen words.
final class ConfirmationFailed extends ConfirmationFailure {
  const ConfirmationFailed(this.kind);

  final AuthFailureKind kind;
}

/// Why a reader was not confirmed.
enum ConfirmationRefusal {
  wrongPassword,

  /// The provider's sign-in failed.
  unconfirmed,

  /// The reader closed the passkey sheet, or let it time out. It is said,
  /// unlike a closed provider's sheet, because the system answers both the
  /// same way and the reader may not have closed it.
  passkeyCancelled,

  /// The device could not use the passkey, or the API did not take it.
  passkeyFailed,

  /// The account holds no passkey any more.
  passkeyNone;

  String copy(AppMessages messages) => switch (this) {
    wrongPassword => messages.stepConfirmationErrorsWrongPassword,
    unconfirmed => messages.stepConfirmationErrorsUnconfirmed,
    passkeyCancelled => messages.passkeysErrorsConfirmCancelled,
    passkeyFailed => messages.passkeysConfirmFailed,
    passkeyNone => messages.passkeysErrorsConfirmNone,
  };
}

/// The ways [confirmation] lets the reader confirm a step on the screen that
/// takes it: the password field and the button that sends it, or a button for
/// the passkey and one per linked provider.
///
/// It stands inside the screen's own [Form], which validates the password
/// field with the rest when the screen handles [onChosen].
class AccountConfirmationForm extends StatefulWidget {
  const AccountConfirmationForm({
    super.key,
    required this.confirmation,
    required this.busy,
    required this.passwordKey,
    required this.passwordLabel,
    required this.submitKey,
    required this.submitLabel,
    required this.signInKeyPrefix,
    required this.passkeyLabel,
    required this.providerLabel,
    required this.onChosen,
    this.signInNote,
    this.detail,
    this.buttonStyle,
  });

  final AccountConfirmation confirmation;

  /// Whether a step is being sent, which holds every button.
  final bool busy;

  final Key passwordKey;
  final String passwordLabel;
  final Key submitKey;
  final String submitLabel;

  /// What the key of each passkey and provider button starts with, before
  /// `passkey` or the provider's name.
  final String signInKeyPrefix;
  final String passkeyLabel;
  final String Function(IdentityProvider provider) providerLabel;

  final ValueChanged<ConfirmationMethod> onChosen;

  /// What is said above the passkey and provider buttons.
  final Widget? signInNote;

  /// A field the step takes beside the confirmation, above the buttons.
  final Widget? detail;

  final ButtonStyle? buttonStyle;

  @override
  State<AccountConfirmationForm> createState() =>
      _AccountConfirmationFormState();
}

class _AccountConfirmationFormState extends State<AccountConfirmationForm> {
  final _passwordController = TextEditingController();

  @override
  void dispose() {
    _passwordController.dispose();
    super.dispose();
  }

  void _choosePassword() {
    widget.onChosen(_PasswordMethod(_passwordController.text));
  }

  void _choosePasskey() {
    final authenticator = PasskeyAuthenticatorScope.maybeOf(context);
    if (authenticator != null) {
      widget.onChosen(_PasskeyMethod(authenticator));
    }
  }

  void _chooseProvider(IdentityProvider provider, SignInProviders providers) {
    final signIn = ProviderSignInScope.maybeOf(context);
    if (signIn != null) {
      widget.onChosen(_ProviderMethod(signIn, provider, providers));
    }
  }

  @override
  Widget build(BuildContext context) {
    final providers = widget.confirmation.providers;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: providers == null ? _password() : _signIn(providers),
    );
  }

  List<Widget> _password() {
    final messages = AppMessages.of(context);
    final detail = widget.detail;
    return [
      PasswordField(
        key: widget.passwordKey,
        controller: _passwordController,
        label: widget.passwordLabel,
        autofillHints: const [AutofillHints.password],
        textInputAction: detail == null
            ? TextInputAction.done
            : TextInputAction.next,
        validator: (value) => (value ?? '').isEmpty
            ? messages.authValidationPasswordRequired
            : null,
        onFieldSubmitted: detail == null ? (_) => _choosePassword() : null,
      ),
      if (detail != null) ...[const SizedBox(height: 16), detail],
      const SizedBox(height: 24),
      FilledButton(
        key: widget.submitKey,
        style: widget.buttonStyle,
        onPressed: widget.busy ? null : _choosePassword,
        child: widget.busy
            ? const SizedBox.square(
                dimension: 20,
                child: CircularProgressIndicator(strokeWidth: 2),
              )
            : AutospacedText(widget.submitLabel),
      ),
    ];
  }

  List<Widget> _signIn(SignInProviders providers) {
    final detail = widget.detail;
    return [
      ?widget.signInNote,
      ?detail,
      if (widget.confirmation.passkey) ...[
        SizedBox(height: detail == null ? 16 : 24),
        FilledButton(
          key: ValueKey('${widget.signInKeyPrefix}passkey'),
          style: widget.buttonStyle,
          onPressed: widget.busy ? null : _choosePasskey,
          child: AutospacedText(widget.passkeyLabel),
        ),
      ],
      for (final provider in widget.confirmation.linked) ...[
        const SizedBox(height: 16),
        FilledButton(
          key: ValueKey('${widget.signInKeyPrefix}${provider.name}'),
          style: widget.buttonStyle,
          onPressed: widget.busy
              ? null
              : () => _chooseProvider(provider, providers),
          child: AutospacedText(widget.providerLabel(provider)),
        ),
      ],
    ];
  }
}
