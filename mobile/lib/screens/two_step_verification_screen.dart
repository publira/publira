import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:publira/auth/account_confirmation.dart';
import 'package:publira/auth/account_confirmation_form.dart';
import 'package:publira/auth/auth_controller.dart';
import 'package:publira/auth/auth_failure.dart';
import 'package:publira/auth/auth_failure_copy.dart';
import 'package:publira/auth/auth_scope.dart';
import 'package:publira/auth/identity_provider.dart';
import 'package:publira/auth/passkey.dart';
import 'package:publira/auth/provider_sign_in.dart';
import 'package:publira/auth/sensitive_clipboard.dart';
import 'package:publira/auth/signed_out_notice.dart';
import 'package:publira/auth/two_step_verification.dart';
import 'package:publira/l10n/formatting.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/layout/qr_code_image.dart';
import 'package:publira/layout/window_width.dart';
import 'package:publira/links/link_scope.dart';
import 'package:publira/navigation/app_tabs.dart';
import 'package:publira/screens/two_step_sign_in_screen.dart';
import 'package:publira/typography/autospaced_text.dart';

/// The signed-in reader's multi-factor authentication, the same one the tenant's
/// site and console ask for, through `AuthService/GetMfaStatus`.
///
/// **Turn on** sets an authenticator up (`AuthService/StartMfaEnrollment`)
/// and shows the setup key, to copy into an authenticator on this device, and
/// a QR code, for one on another device; a code from it turns multi-factor
/// authentication on (`AuthService/ConfirmMfaEnrollment`) and shows the ten
/// recovery codes this once, to copy or share. Either value passes the second
/// step for the account, so it is copied only through [SensitiveClipboard],
/// and taken back off the clipboard once the screen stops showing it. Once
/// on, **Regenerate recovery codes** replaces them for a code from the
/// authenticator (`AuthService/RegenerateMfaRecoveryCodes`), and **Turn off**
/// takes it off (`AuthService/DisableMfa`) for the password and a code, from
/// the authenticator or a recovery code. An account without a password confirms
/// the turning off with one of its passkeys or a fresh sign-in to a provider
/// linked to it instead, as it confirms a deletion.
class TwoStepVerificationScreen extends StatefulWidget {
  const TwoStepVerificationScreen({super.key});

  @override
  State<TwoStepVerificationScreen> createState() =>
      _TwoStepVerificationScreenState();
}

/// Which form the screen shows.
sealed class _Step {
  const _Step();
}

/// The state of the account, and what can be done with it.
class _Overview extends _Step {
  const _Overview();
}

/// An authenticator set up and waiting for its first code.
class _Enrolling extends _Step {
  const _Enrolling(this.enrollment);

  final MfaEnrollment enrollment;
}

/// Recovery codes just handed out, which the API never answers again.
class _RecoveryCodes extends _Step {
  const _RecoveryCodes(this.codes);

  final List<String> codes;
}

class _Regenerating extends _Step {
  const _Regenerating();
}

class _Disabling extends _Step {
  const _Disabling();
}

/// Why the last step did not go through, said above the form it was sent
/// from.
enum _Failure {
  enableFailed,
  setUpInConsole,
  regenerateFailed,
  invalidCode,
  locked,
}

class _TwoStepVerificationScreenState extends State<TwoStepVerificationScreen> {
  final _formKey = GlobalKey<FormState>();
  final _codeController = TextEditingController();
  final _clipboard = SensitiveClipboard();

  MfaStatus? _status;

  /// How the account confirms turning multi-factor authentication off.
  AccountConfirmation? _confirmation;
  var _loadFailed = false;
  var _started = false;

  _Step _step = const _Overview();
  var _busy = false;
  ScreenFailure<_Failure>? _failure;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    // The tab stays mounted while another is on screen, which shows nothing
    // of what was copied here.
    if (!AppTabScope.isActive(context)) {
      unawaited(_clipboard.clear());
    }
    if (!_started) {
      _started = true;
      unawaited(_load());
    }
  }

  @override
  void dispose() {
    unawaited(_clipboard.clear());
    _codeController.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final auth = AuthScope.of(context);
    final signIn = ProviderSignInScope.maybeOf(context);
    final passkeys = PasskeyAuthenticatorScope.maybeOf(context);
    if (!auth.isSignedIn) {
      return;
    }
    if (_loadFailed) {
      setState(() {
        _loadFailed = false;
      });
    }
    try {
      final (status, confirmation) = await (
        auth.readMfaStatus(),
        AccountConfirmation.read(auth, signIn, passkeys),
      ).wait;
      if (!mounted) {
        return;
      }
      setState(() {
        _status = status;
        _confirmation = confirmation;
      });
    } on Object {
      if (!mounted) {
        return;
      }
      setState(() {
        _status = null;
        _confirmation = null;
        _loadFailed = true;
      });
    }
  }

  /// Shows [step] with empty fields and nothing said about the last one.
  void _show(_Step step) {
    unawaited(_clipboard.clear());
    setState(() {
      _step = step;
      _failure = null;
      _codeController.clear();
    });
  }

  /// Runs [change] with the screen held, and returns what it answered, or
  /// `null` once [failureOf] has worded why it did not go through.
  Future<T?> _run<T>(
    Future<T> Function(AuthController auth) change,
    _Failure Function(AuthFailureKind kind) failureOf,
  ) async {
    final auth = AuthScope.of(context);
    setState(() {
      _busy = true;
      _failure = null;
    });
    ScreenFailure<_Failure>? failure;
    T? result;
    try {
      result = await change(auth);
    } on AuthFailure catch (error) {
      failure = (
        kind: error.kind,
        reason: switch (error.kind) {
          AuthFailureKind.mfaInvalidCode => _Failure.invalidCode,
          AuthFailureKind.mfaLocked => _Failure.locked,
          final kind => failureOf(kind),
        },
      );
    } on Exception {
      failure = (
        kind: AuthFailureKind.unexpected,
        reason: failureOf(AuthFailureKind.unexpected),
      );
    }
    if (mounted) {
      setState(() {
        _busy = false;
        _failure = failure;
      });
    }
    return failure == null ? result : null;
  }

  Future<void> _start() async {
    final enrollment = await _run(
      (auth) => auth.startMfaEnrollment(),
      (kind) => kind == AuthFailureKind.mfaSetUpInConsole
          ? _Failure.setUpInConsole
          : _Failure.enableFailed,
    );
    if (enrollment != null && mounted) {
      _show(_Enrolling(enrollment));
    }
  }

  Future<void> _confirm() async {
    if (_busy || !(_formKey.currentState?.validate() ?? false)) {
      return;
    }
    final messenger = ScaffoldMessenger.of(context);
    final messages = AppMessages.of(context);
    final code = _codeController.text.trim();
    final codes = await _run(
      (auth) => auth.confirmMfaEnrollment(code),
      (kind) => kind == AuthFailureKind.mfaSetUpInConsole
          ? _Failure.setUpInConsole
          : _Failure.enableFailed,
    );
    if (codes == null || !mounted) {
      return;
    }
    messenger.showSnackBar(
      SnackBar(content: AutospacedText(messages.twoStepVerificationEnabled)),
    );
    _show(_RecoveryCodes(codes));
    await _load();
  }

  Future<void> _regenerate() async {
    if (_busy || !(_formKey.currentState?.validate() ?? false)) {
      return;
    }
    final messenger = ScaffoldMessenger.of(context);
    final messages = AppMessages.of(context);
    final code = _codeController.text.trim();
    final codes = await _run(
      (auth) => auth.regenerateMfaRecoveryCodes(code),
      (_) => _Failure.regenerateFailed,
    );
    if (codes == null || !mounted) {
      return;
    }
    messenger.showSnackBar(
      SnackBar(
        content: AutospacedText(messages.twoStepVerificationRegenerated),
      ),
    );
    _show(_RecoveryCodes(codes));
    await _load();
  }

  Future<void> _disabled() async {
    final messages = AppMessages.of(context);
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(content: AutospacedText(messages.twoStepVerificationDisabled)),
    );
    _show(const _Overview());
    await _load();
  }

  Future<void> _copy(String text, String copied) async {
    final messenger = ScaffoldMessenger.of(context);
    await _clipboard.copy(text);
    messenger.showSnackBar(SnackBar(content: AutospacedText(copied)));
  }

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    final signedIn = AuthScope.of(context).isSignedIn;
    return Scaffold(
      appBar: AppBar(title: AutospacedText(messages.twoStepVerificationTitle)),
      body: SafeArea(
        child: !signedIn
            ? const SignedOutNotice()
            : SingleChildScrollView(
                key: const ValueKey('multi-factor-authentication-body'),
                padding: const EdgeInsets.all(24),
                child: ReadableWidth(child: _body(messages)),
              ),
      ),
    );
  }

  Widget _body(AppMessages messages) {
    final status = _status;
    final confirmation = _confirmation;
    if (status == null || confirmation == null) {
      if (!_loadFailed) {
        return const Center(child: CircularProgressIndicator());
      }
      return Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          AutospacedText(
            messages.twoStepVerificationLoadFailed,
            key: const ValueKey('multi-factor-authentication-load-error'),
          ),
          const SizedBox(height: 16),
          OutlinedButton(
            key: const ValueKey('multi-factor-authentication-retry'),
            onPressed: () => unawaited(_load()),
            child: AutospacedText(messages.commonRetry),
          ),
        ],
      );
    }
    return Form(
      key: _formKey,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: switch (_step) {
          _Overview() => _overview(messages, status),
          _Enrolling(:final enrollment) => _enrolling(messages, enrollment),
          _RecoveryCodes(:final codes) => _recoveryCodes(messages, codes),
          _Regenerating() => _regenerating(messages),
          _Disabling() => [
            _DisableForm(
              confirmation: confirmation,
              onDisabled: () => unawaited(_disabled()),
              onCancel: () => _show(const _Overview()),
            ),
          ],
        },
      ),
    );
  }

  List<Widget> _overview(AppMessages messages, MfaStatus status) {
    return [
      AutospacedText(messages.twoStepVerificationDescription),
      const SizedBox(height: 16),
      AutospacedText(
        switch (status) {
          MfaStatus(enabled: true, :final enabledAt?) =>
            messages.twoStepVerificationStatusEnabled(
              date: messages.formatDate(enabledAt),
            ),
          // An enabled account the API sent no date for is still on.
          MfaStatus(enabled: true) => messages.twoStepVerificationEnabled,
          MfaStatus() => messages.twoStepVerificationStatusDisabled,
        },
        key: const ValueKey('multi-factor-authentication-status'),
        style: Theme.of(context).textTheme.titleMedium,
      ),
      if (status.enabled) ...[
        const SizedBox(height: 8),
        AutospacedText(
          messages.twoStepVerificationRemainingRecoveryCodes(
            count: status.remainingRecoveryCodes,
          ),
          key: const ValueKey('multi-factor-authentication-remaining'),
        ),
      ],
      ..._failureNotice(messages),
      const SizedBox(height: 24),
      if (!status.enabled)
        FilledButton(
          key: const ValueKey('multi-factor-authentication-enable'),
          onPressed: _busy ? null : () => unawaited(_start()),
          child: _busy
              ? const _Progress()
              : AutospacedText(messages.twoStepVerificationEnable),
        )
      else ...[
        OutlinedButton(
          key: const ValueKey('multi-factor-authentication-regenerate'),
          onPressed: _busy ? null : () => _show(const _Regenerating()),
          child: AutospacedText(messages.twoStepVerificationRegenerate),
        ),
        const SizedBox(height: 8),
        OutlinedButton(
          key: const ValueKey('multi-factor-authentication-disable'),
          onPressed: _busy ? null : () => _show(const _Disabling()),
          child: AutospacedText(messages.twoStepVerificationDisable),
        ),
      ],
    ];
  }

  List<Widget> _enrolling(AppMessages messages, MfaEnrollment enrollment) {
    final theme = Theme.of(context);
    return [
      AutospacedText(messages.twoStepVerificationSetupDescription),
      const SizedBox(height: 24),
      Center(
        child: QrCodeImage(
          key: const ValueKey('multi-factor-authentication-qr'),
          data: enrollment.otpauthUri,
          semanticLabel: messages.twoStepVerificationQrLabel,
        ),
      ),
      const SizedBox(height: 24),
      AutospacedText(
        messages.twoStepVerificationSecretLabel,
        style: theme.textTheme.labelLarge,
      ),
      const SizedBox(height: 4),
      // Not selectable: the system's copy would put it on the clipboard
      // unmarked, and the button below copies the whole of it.
      AutospacedText(
        enrollment.secret,
        key: const ValueKey('multi-factor-authentication-secret'),
        style: theme.textTheme.bodyLarge?.copyWith(
          fontFamily: 'monospace',
          letterSpacing: 1,
        ),
      ),
      const SizedBox(height: 8),
      OutlinedButton.icon(
        key: const ValueKey('multi-factor-authentication-secret-copy'),
        icon: const Icon(Icons.copy),
        onPressed: () => unawaited(
          _copy(enrollment.secret, messages.twoStepVerificationSecretCopied),
        ),
        label: AutospacedText(messages.twoStepVerificationSecretCopy),
      ),
      const SizedBox(height: 24),
      ..._failureNotice(messages, bottom: 16),
      TwoStepCodeField(
        key: const ValueKey('multi-factor-authentication-code'),
        controller: _codeController,
        label: messages.twoStepCodeLabel,
        help: messages.twoStepVerificationCodeHelp,
        authenticatorOnly: true,
        onSubmitted: () => unawaited(_confirm()),
      ),
      const SizedBox(height: 24),
      FilledButton(
        key: const ValueKey('multi-factor-authentication-confirm'),
        onPressed: _busy ? null : () => unawaited(_confirm()),
        child: _busy
            ? const _Progress()
            : AutospacedText(messages.twoStepVerificationConfirm),
      ),
      const SizedBox(height: 8),
      _cancel(messages),
    ];
  }

  List<Widget> _recoveryCodes(AppMessages messages, List<String> codes) {
    final theme = Theme.of(context);
    final share = LinkScope.maybeOf(context)?.share;
    final text = codes.join('\n');
    return [
      AutospacedText(
        messages.twoStepVerificationRecoveryCodesTitle,
        style: theme.textTheme.titleMedium,
      ),
      const SizedBox(height: 8),
      AutospacedText(messages.twoStepVerificationRecoveryCodesDescription),
      const SizedBox(height: 16),
      DecoratedBox(
        decoration: BoxDecoration(
          color: theme.colorScheme.surfaceContainerHighest,
          borderRadius: BorderRadius.circular(8),
        ),
        child: Padding(
          padding: const EdgeInsets.all(16),
          // Not selectable, as the setup key is not.
          child: AutospacedText(
            text,
            key: const ValueKey('multi-factor-authentication-recovery-codes'),
            style: theme.textTheme.bodyLarge?.copyWith(
              fontFamily: 'monospace',
              height: 1.6,
            ),
          ),
        ),
      ),
      const SizedBox(height: 16),
      OutlinedButton.icon(
        key: const ValueKey('multi-factor-authentication-recovery-codes-copy'),
        icon: const Icon(Icons.copy),
        onPressed: () => unawaited(
          _copy(text, messages.twoStepVerificationRecoveryCodesCopied),
        ),
        label: AutospacedText(messages.twoStepVerificationRecoveryCodesCopy),
      ),
      if (share != null) ...[
        const SizedBox(height: 8),
        OutlinedButton.icon(
          key: const ValueKey(
            'multi-factor-authentication-recovery-codes-share',
          ),
          icon: const Icon(Icons.share_outlined),
          onPressed: () => unawaited(
            share.shareText(
              text: text,
              title: messages.twoStepVerificationRecoveryCodesTitle,
            ),
          ),
          label: AutospacedText(messages.twoStepVerificationRecoveryCodesShare),
        ),
      ],
      const SizedBox(height: 24),
      FilledButton(
        key: const ValueKey('multi-factor-authentication-done'),
        onPressed: () => _show(const _Overview()),
        child: AutospacedText(messages.twoStepVerificationDone),
      ),
    ];
  }

  List<Widget> _regenerating(AppMessages messages) {
    return [
      AutospacedText(
        messages.twoStepVerificationRecoveryCodesTitle,
        style: Theme.of(context).textTheme.titleMedium,
      ),
      const SizedBox(height: 8),
      AutospacedText(messages.twoStepVerificationRegenerateDescription),
      const SizedBox(height: 24),
      ..._failureNotice(messages, bottom: 16),
      TwoStepCodeField(
        key: const ValueKey('multi-factor-authentication-code'),
        controller: _codeController,
        label: messages.twoStepCodeLabel,
        help: messages.twoStepVerificationCodeHelp,
        authenticatorOnly: true,
        autofocus: true,
        onSubmitted: () => unawaited(_regenerate()),
      ),
      const SizedBox(height: 24),
      FilledButton(
        key: const ValueKey('multi-factor-authentication-regenerate-submit'),
        onPressed: _busy ? null : () => unawaited(_regenerate()),
        child: _busy
            ? const _Progress()
            : AutospacedText(messages.twoStepVerificationRegenerate),
      ),
      const SizedBox(height: 8),
      _cancel(messages),
    ];
  }

  Widget _cancel(AppMessages messages) =>
      _CancelButton(onPressed: _busy ? null : () => _show(const _Overview()));

  List<Widget> _failureNotice(AppMessages messages, {double bottom = 0}) {
    final failure = _failure;
    if (failure == null) {
      return const [];
    }
    return [
      if (bottom == 0) const SizedBox(height: 16),
      _FailureText(_failureCopy(messages, failure)),
      if (bottom > 0) SizedBox(height: bottom),
    ];
  }

  String _failureCopy(AppMessages messages, ScreenFailure<_Failure> failure) {
    return authFailureCopy(messages, failure.kind, switch (failure.reason) {
      _Failure.enableFailed => messages.twoStepVerificationEnableFailed,
      _Failure.setUpInConsole =>
        messages.twoStepVerificationErrorsSetUpInConsole,
      _Failure.regenerateFailed => messages.twoStepVerificationRegenerateFailed,
      _Failure.invalidCode => messages.twoStepErrorsInvalidCode,
      _Failure.locked => messages.twoStepErrorsLocked,
    });
  }
}

class _Progress extends StatelessWidget {
  const _Progress();

  @override
  Widget build(BuildContext context) => const SizedBox.square(
    dimension: 20,
    child: CircularProgressIndicator(strokeWidth: 2),
  );
}

class _CancelButton extends StatelessWidget {
  const _CancelButton({required this.onPressed});

  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) => TextButton(
    key: const ValueKey('multi-factor-authentication-cancel'),
    onPressed: onPressed,
    child: AutospacedText(AppMessages.of(context).commonCancel),
  );
}

class _FailureText extends StatelessWidget {
  const _FailureText(this.copy);

  final String copy;

  @override
  Widget build(BuildContext context) => AutospacedText(
    copy,
    key: const ValueKey('multi-factor-authentication-error'),
    style: TextStyle(color: Theme.of(context).colorScheme.error),
  );
}

/// Turns multi-factor authentication off, for a code from the authenticator or a
/// recovery code and what [confirmation] asks for.
class _DisableForm extends StatefulWidget {
  const _DisableForm({
    required this.confirmation,
    required this.onDisabled,
    required this.onCancel,
  });

  final AccountConfirmation confirmation;
  final VoidCallback onDisabled;
  final VoidCallback onCancel;

  @override
  State<_DisableForm> createState() => _DisableFormState();
}

class _DisableFormState extends State<_DisableForm> {
  final _formKey = GlobalKey<FormState>();
  final _codeController = TextEditingController();

  var _busy = false;
  ConfirmationFailure? _failure;

  @override
  void dispose() {
    _codeController.dispose();
    super.dispose();
  }

  Future<void> _submit(ConfirmationMethod method) async {
    if (_busy || !(_formKey.currentState?.validate() ?? false)) {
      return;
    }
    final auth = AuthScope.of(context);
    final code = _codeController.text.trim();
    setState(() {
      _busy = true;
      _failure = null;
    });
    final result = await method.send(
      withPassword: (password) =>
          auth.disableMfa(password: password, code: code),
      withPasskey: (authenticator) =>
          auth.disableMfaWithPasskey(authenticator, code: code),
      withProvider: (credential) =>
          auth.disableMfaWithProvider(credential, code: code),
    );
    if (!mounted) {
      return;
    }
    setState(() {
      _busy = false;
      _failure = result is ConfirmationFailure ? result : null;
    });
    if (result is ConfirmationAccepted) {
      widget.onDisabled();
    }
  }

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    final colors = Theme.of(context).colorScheme;
    final confirmation = widget.confirmation;
    final failure = _failure;
    return Form(
      key: _formKey,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          AutospacedText(
            messages.twoStepVerificationDisableHeading,
            style: Theme.of(context).textTheme.titleMedium,
          ),
          const SizedBox(height: 8),
          AutospacedText(messages.twoStepVerificationDisableDescription),
          const SizedBox(height: 24),
          if (failure != null) ...[
            _FailureText(_failureCopy(messages, failure)),
            const SizedBox(height: 16),
          ],
          if (confirmation.available)
            AccountConfirmationForm(
              confirmation: confirmation,
              busy: _busy,
              passwordKey: const ValueKey(
                'multi-factor-authentication-password',
              ),
              passwordLabel: messages.twoStepVerificationPasswordLabel,
              submitKey: const ValueKey(
                'multi-factor-authentication-disable-submit',
              ),
              submitLabel: messages.twoStepVerificationDisable,
              signInKeyPrefix: 'multi-factor-authentication-disable-',
              passkeyLabel: messages.twoStepVerificationDisableWithPasskey,
              providerLabel: (provider) => switch (provider) {
                IdentityProvider.apple =>
                  messages.twoStepVerificationDisableWithApple,
                IdentityProvider.google =>
                  messages.twoStepVerificationDisableWithGoogle,
                IdentityProvider.microsoft =>
                  messages.twoStepVerificationDisableWithMicrosoft,
              },
              detail: TwoStepCodeField(
                key: const ValueKey('multi-factor-authentication-code'),
                controller: _codeController,
                label: messages.twoStepCodeLabel,
                help: messages.twoStepVerificationCodeOrRecoveryHelp,
                authenticatorOnly: false,
              ),
              buttonStyle: FilledButton.styleFrom(
                backgroundColor: colors.error,
                foregroundColor: colors.onError,
              ),
              onChosen: (method) => unawaited(_submit(method)),
            )
          else
            AutospacedText(
              messages.twoStepVerificationDisableNoConfirmation,
              key: const ValueKey(
                'multi-factor-authentication-disable-unavailable',
              ),
            ),
          const SizedBox(height: 8),
          _CancelButton(onPressed: _busy ? null : widget.onCancel),
        ],
      ),
    );
  }

  String _failureCopy(AppMessages messages, ConfirmationFailure failure) {
    return switch (failure) {
      ConfirmationRefused(:final refusal) => refusal.copy(messages),
      ConfirmationFailed(:final kind) => switch (kind) {
        AuthFailureKind.mfaInvalidCode =>
          messages.twoStepErrorsInvalidCodeOrRecoveryCode,
        AuthFailureKind.mfaLocked => messages.twoStepErrorsLocked,
        // A code is refused as the two above, so this is the provider's token:
        // it is another account's, or did not verify.
        AuthFailureKind.invalidInput =>
          messages.stepConfirmationErrorsUnconfirmed,
        _ => authFailureCopy(
          messages,
          kind,
          messages.twoStepVerificationDisableFailed,
        ),
      },
    };
  }
}
