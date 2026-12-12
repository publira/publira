import 'dart:async';

import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/auth/auth_failure.dart';
import 'package:publira/auth/auth_scope.dart';
import 'package:publira/forms/password_field.dart';
import 'package:publira/forms/password_input.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/layout/window_width.dart';
import 'package:publira/navigation/app_tabs.dart';
import 'package:publira/router.dart';
import 'package:publira/typography/autospaced_text.dart';

/// Where a password reset link lands: it takes a new password and spends the
/// link's token on it through `AuthService/ConfirmPasswordReset`.
///
/// The app claims the site's `/confirm-password` path, so a reader who opens
/// the link on a device carrying this build sets the password here rather
/// than in a browser. The API cannot tell whether a token is good without
/// spending it, so the form is offered for any token and a dead link is found
/// out on submit; a link without one is known to be dead before that.
///
/// A link the API never issued, or one whose time has run out, leads back to
/// [AppRoutes.resetPassword]; a reset the API could not be reached for keeps
/// the form to submit again.
class ConfirmPasswordScreen extends StatefulWidget {
  const ConfirmPasswordScreen({super.key, required this.token});

  /// The value the link's `token` query carries. Empty for a link that lost
  /// it.
  final String token;

  @override
  State<ConfirmPasswordScreen> createState() => _ConfirmPasswordScreenState();
}

class _ConfirmPasswordScreenState extends State<ConfirmPasswordScreen> {
  final _formKey = GlobalKey<FormState>();
  final _passwordController = TextEditingController();
  final _confirmController = TextEditingController();

  var _submitting = false;
  var _done = false;

  /// Why the last attempt failed, rendered in the current locale on each
  /// build rather than as the copy of the locale it failed under.
  late AuthFailureKind? _failure = widget.token.isEmpty
      ? AuthFailureKind.linkInvalid
      : null;

  /// The password the API last refused for its length, which the password
  /// field says is refused for as long as it holds it.
  PasswordLengthRefusal? _refusedPassword;

  @override
  void dispose() {
    _passwordController.dispose();
    _confirmController.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_submitting || !(_formKey.currentState?.validate() ?? false)) {
      return;
    }
    final auth = AuthScope.of(context);
    final password = _passwordController.text;
    setState(() {
      _submitting = true;
      _failure = null;
    });
    AuthFailureKind? failure;
    try {
      await auth.confirmPasswordReset(
        token: widget.token,
        newPassword: password,
      );
    } on AuthFailure catch (error) {
      failure = error.kind;
    } on Exception {
      failure = AuthFailureKind.unexpected;
    }
    if (!mounted) {
      return;
    }
    // A refusal for the password's length is said on the password field,
    // and leaves the link unspent for a longer one.
    final refused = passwordLengthRefusal(failure, password);
    setState(() {
      _submitting = false;
      _failure = refused == null ? failure : null;
      _refusedPassword = refused ?? _refusedPassword;
      _done = failure == null;
    });
    if (refused != null) {
      _formKey.currentState?.validate();
    }
  }

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    return Scaffold(
      appBar: AppBar(title: AutospacedText(messages.confirmPasswordTitle)),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: ReadableWidth(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: _body(messages),
            ),
          ),
        ),
      ),
    );
  }

  List<Widget> _body(AppMessages messages) {
    if (_done) {
      return [
        AutospacedText(
          messages.confirmPasswordDone,
          key: const ValueKey('confirm-password-done'),
        ),
        const SizedBox(height: 24),
        FilledButton(
          key: const ValueKey('confirm-password-sign-in'),
          onPressed: () => _leaveFor(AppRoutes.signIn),
          child: AutospacedText(messages.commonSignIn),
        ),
      ];
    }
    final failure = _failure;
    // A link that is dead stays dead however often it is submitted, so the
    // form gives way to the request for a new one.
    if (failure == AuthFailureKind.linkInvalid ||
        failure == AuthFailureKind.linkExpired) {
      return [
        AutospacedText(
          failure == AuthFailureKind.linkExpired
              ? messages.confirmPasswordExpired
              : messages.confirmPasswordInvalidToken,
          key: const ValueKey('confirm-password-link-error'),
          style: TextStyle(color: Theme.of(context).colorScheme.error),
        ),
        const SizedBox(height: 24),
        FilledButton(
          key: const ValueKey('confirm-password-request-again'),
          onPressed: () => _leaveFor(AppRoutes.resetPassword),
          child: AutospacedText(messages.confirmPasswordRequestAgain),
        ),
      ];
    }
    return [
      Form(
        key: _formKey,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (failure != null) ...[
              AutospacedText(
                _failureCopy(messages, failure),
                key: const ValueKey('confirm-password-error'),
                style: TextStyle(color: Theme.of(context).colorScheme.error),
              ),
              const SizedBox(height: 16),
            ],
            PasswordField(
              key: const ValueKey('confirm-password-password'),
              controller: _passwordController,
              label: messages.confirmPasswordPasswordLabel,
              autofillHints: const [AutofillHints.newPassword],
              textInputAction: TextInputAction.next,
              helper: newPasswordRequirement(messages),
              validator: (value) => validateNewPassword(
                messages,
                value ?? '',
                refused: _refusedPassword,
              ),
            ),
            const SizedBox(height: 16),
            PasswordField(
              key: const ValueKey('confirm-password-password-confirm'),
              controller: _confirmController,
              label: messages.confirmPasswordPasswordConfirmLabel,
              autofillHints: const [AutofillHints.newPassword],
              textInputAction: TextInputAction.done,
              validator: (value) => validatePasswordConfirmation(
                messages,
                value ?? '',
                password: _passwordController.text,
              ),
              onFieldSubmitted: (_) => unawaited(_submit()),
            ),
            const SizedBox(height: 24),
            FilledButton(
              key: const ValueKey('confirm-password-submit'),
              onPressed: _submitting ? null : () => unawaited(_submit()),
              child: _submitting
                  ? const SizedBox.square(
                      dimension: 20,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : AutospacedText(messages.confirmPasswordSubmit),
            ),
          ],
        ),
      ),
    ];
  }

  /// Replaces this screen, so the back gesture does not return to a link
  /// that has been spent or is dead.
  void _leaveFor(String location) {
    if (context.canPop()) {
      context.pushReplacementInTab(location);
    } else {
      context.goInTab(location);
    }
  }

  String _failureCopy(AppMessages messages, AuthFailureKind failure) {
    return switch (failure) {
      AuthFailureKind.network => messages.errorsRpcUnavailable,
      AuthFailureKind.rateLimited => messages.errorsRpcRateLimited,
      _ => messages.confirmPasswordFailed,
    };
  }
}
