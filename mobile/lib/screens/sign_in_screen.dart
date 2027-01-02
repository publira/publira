import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/auth/auth_failure.dart';
import 'package:publira/auth/auth_failure_copy.dart';
import 'package:publira/auth/auth_scope.dart';
import 'package:publira/auth/two_step_verification.dart';
import 'package:publira/contact/contact_repository.dart';
import 'package:publira/forms/email_input.dart';
import 'package:publira/forms/password_field.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/layout/window_width.dart';
import 'package:publira/navigation/app_tabs.dart';
import 'package:publira/router.dart';
import 'package:publira/screens/provider_sign_in_buttons.dart';
import 'package:publira/screens/sign_in_panel.dart';
import 'package:publira/typography/autospaced_text.dart';

/// Email and password sign-in against `AuthService/Login`.
///
/// An account that holds an authenticator goes on to
/// [AppRoutes.twoStepSignIn] for its code, which is handed the challenge the
/// password earned.
///
/// Creating an account and resetting a password are screens of their own,
/// which this form leads to. `AuthService/Login` refuses an account whose
/// address is unconfirmed, and the form then offers a fresh link for the
/// address it was given. It refuses a suspended account too, which no link
/// lets in, and the form then leads to the contact form instead.
///
/// The form is set against the tenant's [SignInPanel]: above it in a narrow
/// window, beside it once the window has room for two halves.
class SignInScreen extends StatefulWidget {
  const SignInScreen({super.key, this.returnTo});

  /// Where the reader lands once signed in, in place of this form. `null`
  /// goes back to whatever sent them here.
  final String? returnTo;

  @override
  State<SignInScreen> createState() => _SignInScreenState();
}

class _SignInScreenState extends State<SignInScreen> {
  final _formKey = GlobalKey<FormState>();
  final _emailController = TextEditingController();
  final _passwordController = TextEditingController();

  var _submitting = false;

  /// Why the last attempt failed, rendered in the current locale on each
  /// build rather than as the copy of the locale it failed under.
  AuthFailureKind? _failure;

  @override
  void dispose() {
    _emailController.dispose();
    _passwordController.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_submitting || !(_formKey.currentState?.validate() ?? false)) {
      return;
    }
    final auth = AuthScope.of(context);
    setState(() {
      _submitting = true;
      _failure = null;
    });
    try {
      await auth.signIn(
        email: _emailController.text.trim(),
        password: _passwordController.text,
      );
    } on TwoStepVerificationRequired catch (required) {
      if (!mounted) {
        return;
      }
      setState(() {
        _submitting = false;
      });
      context.pushReplacementInTab(
        AppRoutes.twoStepSignInPath(returnTo: widget.returnTo),
        extra: required.challenge,
      );
      return;
    } on AuthFailure catch (failure) {
      if (!mounted) {
        return;
      }
      setState(() {
        _submitting = false;
        _failure = failure.kind;
      });
      return;
    } catch (_) {
      // Anything the API did not classify — a keychain that refused the write,
      // say. The form has to come back either way, or the button stays
      // disabled and the reader cannot try again.
      if (!mounted) {
        return;
      }
      setState(() {
        _submitting = false;
        _failure = AuthFailureKind.unexpected;
      });
      return;
    }
    if (!mounted) {
      return;
    }
    setState(() {
      _submitting = false;
    });
    leaveSignIn(context, widget.returnTo);
  }

  /// The reset request form, carrying whatever address is typed so far.
  void _openResetPassword() {
    context.pushInTab(
      AppRoutes.resetPasswordPath(email: _emailController.text.trim()),
    );
  }

  /// The resend form, carrying the address the refused attempt used.
  void _openResendVerification() {
    context.pushInTab(
      AppRoutes.resendVerificationPath(email: _emailController.text.trim()),
    );
  }

  /// The sign-up form, in place of this one: its way back to sign-in replaces
  /// it in turn, and a form left under them would be what the reader goes back
  /// to once signed in.
  void _openSignUp() {
    replaceScreen(
      context,
      AppRoutes.signUpPath(returnTo: widget.returnTo ?? _openedFrom(context)),
    );
  }

  /// The contact form, which a guest can send too.
  void _openContact() {
    context.openInTab(AppRoutes.accountContact);
  }

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    final failure = _failure;
    return Scaffold(
      appBar: AppBar(title: AutospacedText(messages.commonSignIn)),
      body: SafeArea(
        child: LayoutBuilder(
          builder: (context, constraints) {
            final form = _buildForm(context, messages, failure);
            if (constraints.maxWidth >= signInPanelBesideWidth) {
              return Row(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Expanded(
                    child: SingleChildScrollView(
                      padding: const EdgeInsets.all(24),
                      child: ReadableWidth(child: form),
                    ),
                  ),
                  const Expanded(child: SignInPanel()),
                ],
              );
            }
            return SingleChildScrollView(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  const SizedBox(
                    height: signInPanelBandHeight,
                    child: SignInPanel(),
                  ),
                  Padding(
                    padding: const EdgeInsets.all(24),
                    child: ReadableWidth(child: form),
                  ),
                ],
              ),
            );
          },
        ),
      ),
    );
  }

  Widget _buildForm(
    BuildContext context,
    AppMessages messages,
    AuthFailureKind? failure,
  ) {
    return Form(
      key: _formKey,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (failure != null) ...[
            AutospacedText(
              _failureCopy(messages, failure),
              key: const ValueKey('sign-in-error'),
              style: TextStyle(color: Theme.of(context).colorScheme.error),
            ),
            const SizedBox(height: 16),
          ],
          TextFormField(
            key: const ValueKey('sign-in-email'),
            controller: _emailController,
            decoration: InputDecoration(
              label: AutospacedText(messages.authEmailLabel),
              border: const OutlineInputBorder(),
            ),
            keyboardType: TextInputType.emailAddress,
            autocorrect: false,
            autofillHints: const [AutofillHints.username],
            textInputAction: TextInputAction.next,
            errorBuilder: (context, error) => AutospacedText(error),
            validator: (value) => validateAuthEmail(messages, value ?? ''),
          ),
          const SizedBox(height: 16),
          PasswordField(
            key: const ValueKey('sign-in-password'),
            controller: _passwordController,
            label: messages.authPasswordLabel,
            autofillHints: const [AutofillHints.password],
            textInputAction: TextInputAction.done,
            validator: (value) => (value ?? '').isEmpty
                ? messages.authValidationPasswordRequired
                : null,
            onFieldSubmitted: (_) => _submit(),
          ),
          const SizedBox(height: 24),
          FilledButton(
            key: const ValueKey('sign-in-submit'),
            onPressed: _submitting ? null : _submit,
            child: _submitting
                ? const SizedBox.square(
                    dimension: 20,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : AutospacedText(messages.commonSignIn),
          ),
          const SizedBox(height: 8),
          TextButton(
            key: const ValueKey('sign-in-forgot-password'),
            onPressed: _openResetPassword,
            child: AutospacedText(messages.signInForgotPassword),
          ),
          // The address is already typed, so the reader is not asked
          // for it again on the way to a replacement link.
          if (failure == AuthFailureKind.emailNotVerified) ...[
            const SizedBox(height: 16),
            OutlinedButton(
              key: const ValueKey('sign-in-resend-verification'),
              onPressed: _openResendVerification,
              child: AutospacedText(messages.authResendVerification),
            ),
          ],
          if (failure == AuthFailureKind.accountSuspended &&
              ContactScope.maybeOf(context) != null) ...[
            const SizedBox(height: 16),
            OutlinedButton(
              key: const ValueKey('sign-in-contact'),
              onPressed: _openContact,
              child: AutospacedText(messages.contactTitle),
            ),
          ],
          ProviderSignInButtons(returnTo: widget.returnTo),
          const SizedBox(height: 24),
          AutospacedText(
            messages.signInNoAccount,
            style: Theme.of(context).textTheme.bodySmall,
          ),
          const SizedBox(height: 8),
          OutlinedButton(
            key: const ValueKey('sign-in-to-sign-up'),
            onPressed: _openSignUp,
            child: AutospacedText(messages.signInSignUp),
          ),
        ],
      ),
    );
  }

  String _failureCopy(AppMessages messages, AuthFailureKind failure) {
    return switch (failure) {
      AuthFailureKind.invalidCredentials =>
        messages.signInErrorsInvalidCredentials,
      AuthFailureKind.emailNotVerified => messages.signInErrorsEmailNotVerified,
      AuthFailureKind.accountSuspended => messages.signInErrorsAccountSuspended,
      _ => authFailureCopy(messages, failure, messages.signInFailed),
    };
  }
}

/// The screens on the stack below the one [context] is on, nearest first.
Iterable<String> _locationsBelow(BuildContext context) {
  Iterable<RouteMatch> screens(List<RouteMatchBase> matches) => matches.expand(
    (match) => switch (match) {
      ShellRouteMatch(:final matches) => screens(matches),
      final RouteMatch match => [match],
      _ => const [],
    },
  );
  final stack = screens(
    GoRouter.of(context).routerDelegate.currentConfiguration.matches,
  ).toList();
  return stack.reversed.skip(1).map((match) => match.matchedLocation);
}

/// The screen that sent a reader to sign in without naming where to return,
/// past the other account forms, and `null` when it is a tab's own.
String? _openedFrom(BuildContext context) {
  final tab = AppTab.of(context);
  const forms = {
    AppRoutes.signIn,
    AppRoutes.resetPassword,
    AppRoutes.resendVerification,
  };
  return _locationsBelow(context)
      .map(tab.locationOf)
      .firstWhere((location) => !forms.contains(location), orElse: () => null);
}

/// Leaves a sign-in screen for [returnTo], in its place so going back does not
/// land on it, or else for whatever asked for a signed-in reader: a locked
/// episode reloads its body from there, and the catalog picks up the account
/// entry point. A [returnTo] that is the screen below is gone back to, rather
/// than opened a second time over itself.
void leaveSignIn(BuildContext context, String? returnTo) {
  if (returnTo != null &&
      _locationsBelow(context).firstOrNull !=
          AppTab.of(context).locate(returnTo)) {
    replaceScreen(context, returnTo);
    return;
  }
  if (context.canPop()) {
    context.pop();
  } else {
    context.go(AppRoutes.catalog);
  }
}

/// Opens [location] on this tab in place of the screen [context] is on, so
/// going back does not return to a form the reader has finished with or a
/// link that has been spent.
void replaceScreen(BuildContext context, String location) {
  if (context.canPop()) {
    context.pushReplacementInTab(location);
  } else {
    context.goInTab(location);
  }
}
