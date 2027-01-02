import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:publira/auth/auth_failure.dart';
import 'package:publira/auth/auth_failure_copy.dart';
import 'package:publira/auth/auth_scope.dart';
import 'package:publira/auth/reader_age.dart';
import 'package:publira/auth/sign_up_requirements.dart';
import 'package:publira/forms/email_input.dart';
import 'package:publira/forms/name_input.dart';
import 'package:publira/forms/password_field.dart';
import 'package:publira/forms/password_input.dart';
import 'package:publira/forms/sign_up_fields.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/layout/window_width.dart';
import 'package:publira/router.dart';
import 'package:publira/screens/sign_in_screen.dart';
import 'package:publira/typography/autospaced_text.dart';

/// Creating a reader account through `AuthService/CreateUser`, and what
/// follows it until the address is confirmed. A reader opens an account here
/// rather than on the website.
///
/// The API answers an accepted sign-up by mailing a confirmation link, and
/// says nothing about whether the address already had an account, so this
/// screen ends the same way either way: it names the address it wrote to and
/// offers to write again. The link itself is opened from the mailbox, and the
/// app takes it at [AppRoutes.verifyEmail].
///
/// The form reads the pages it asks consent to again when it sends, and asks
/// for the consent anew when one was republished in between.
class SignUpScreen extends StatefulWidget {
  const SignUpScreen({super.key, this.returnTo});

  /// Where the reader lands once they have signed in to the new account, which
  /// the sign-in form opened from here is handed.
  final String? returnTo;

  @override
  State<SignUpScreen> createState() => _SignUpScreenState();
}

class _SignUpScreenState extends State<SignUpScreen> {
  final _formKey = GlobalKey<FormState>();
  final _nameController = TextEditingController();
  final _emailController = TextEditingController();
  final _passwordController = TextEditingController();
  final _confirmController = TextEditingController();

  /// The locale the requirements were last read in, which a change of the
  /// device's language moves, reading them again.
  Locale? _locale;
  var _submitting = false;

  /// What the tenant asks of a sign-up — a birth date where it checks ages,
  /// and consent to the pages it names — `null` until `GetTenant` has
  /// answered, and for good when it could not.
  SignUpRequirements? _requirements;

  /// The date the reader picked, `null` while they have picked none. The
  /// field is optional wherever it is offered: an account without a date can
  /// still be created, and the date given later on the account screen.
  DateTime? _birthDate;

  /// Why the last attempt failed, rendered in the current locale on each
  /// build rather than as the copy of the locale it failed under.
  AuthFailureKind? _failure;

  /// The password the API last refused, which the password field says is
  /// refused for as long as it holds it.
  PasswordRefusal? _refusedPassword;

  /// Set when the pages to agree to changed between the form being read and
  /// being sent, which asks the reader for the consent again.
  var _legalPagesChanged = false;

  /// The address the sign-up was accepted for, `null` until it has been.
  /// Holding it is what lets the pending state ask for another mail without
  /// making the reader type the address again.
  String? _pendingEmail;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final locale = Localizations.localeOf(context);
    if (locale == _locale) {
      return;
    }
    _locale = locale;
    unawaited(_readRequirements());
  }

  /// A read that fails leaves the form as a tenant that asks nothing gets it:
  /// the API still refuses a sign-up without the consent it requires.
  Future<void> _readRequirements() async {
    final locale = Localizations.localeOf(context);
    final SignUpRequirements requirements;
    try {
      requirements = await AuthScope.of(
        context,
      ).readSignUpRequirements(locale: locale.toLanguageTag());
    } on Exception {
      return;
    }
    if (!mounted || locale != _locale) {
      return;
    }
    setState(() {
      _requirements = requirements;
    });
  }

  @override
  void dispose() {
    _nameController.dispose();
    _emailController.dispose();
    _passwordController.dispose();
    _confirmController.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_submitting || !(_formKey.currentState?.validate() ?? false)) {
      return;
    }
    final auth = AuthScope.of(context);
    final locale = Localizations.localeOf(context).toLanguageTag();
    final email = _emailController.text.trim();
    final password = _passwordController.text;
    final birthDate = _birthDate;
    final shown = _requirements;
    setState(() {
      _submitting = true;
      _failure = null;
      _legalPagesChanged = false;
    });
    AuthFailureKind? failure;
    try {
      // Read again, so a page republished since the form was read — whose
      // new text a reader may have opened from it — is agreed to anew rather
      // than recorded as the version the form happened to hold.
      final current = await auth.readSignUpRequirements(locale: locale);
      if (current.legalPages.isNotEmpty &&
          (shown == null || !current.asksSameConsentAs(shown))) {
        if (!mounted) {
          return;
        }
        setState(() {
          _submitting = false;
          _requirements = current;
          _legalPagesChanged = true;
        });
        return;
      }
      // Validation has already held the form back without the consent, so
      // the pages on screen are the ones agreed to.
      final agreedPageVersionIds = [
        for (final page in current.legalPages) page.versionId,
      ];
      await auth.signUp(
        name: _nameController.text.trim(),
        email: email,
        password: password,
        birthDate: birthDate == null ? '' : formatBirthDate(birthDate),
        agreedPageVersionIds: agreedPageVersionIds,
        returnTo: widget.returnTo,
      );
    } on AuthFailure catch (error) {
      failure = error.kind;
    } on Exception {
      failure = AuthFailureKind.unexpected;
    }
    if (!mounted) {
      return;
    }
    // A refusal leaves every field as the reader wrote it, so a retry is one
    // correction rather than the whole form again. One the API made of the
    // password itself is said on the password field instead of above the
    // form.
    final refused = passwordRefusal(failure, password);
    setState(() {
      _submitting = false;
      _failure = refused == null ? failure : null;
      _refusedPassword = refused ?? _refusedPassword;
      _pendingEmail = failure == null ? email : null;
    });
    if (refused != null) {
      _formKey.currentState?.validate();
    }
  }

  Future<void> _pickBirthDate() async {
    final picked = await pickBirthDate(context);
    if (picked == null || !mounted) {
      return;
    }
    setState(() {
      _birthDate = picked;
    });
  }

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    final pendingEmail = _pendingEmail;
    return Scaffold(
      appBar: AppBar(
        title: AutospacedText(
          pendingEmail == null
              ? messages.signUpTitle
              : messages.signUpPendingTitle,
        ),
      ),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: ReadableWidth(
            child: pendingEmail == null
                ? _buildForm(messages)
                : _SignUpPending(
                    email: pendingEmail,
                    returnTo: widget.returnTo,
                  ),
          ),
        ),
      ),
    );
  }

  Widget _buildForm(AppMessages messages) {
    final failure = _failure;
    return Form(
      key: _formKey,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (failure != null) ...[
            AutospacedText(
              _failureCopy(messages, failure),
              key: const ValueKey('sign-up-error'),
              style: TextStyle(color: Theme.of(context).colorScheme.error),
            ),
            const SizedBox(height: 16),
          ] else if (_legalPagesChanged) ...[
            AutospacedText(
              messages.signUpErrorsConsentChanged,
              key: const ValueKey('sign-up-consent-changed'),
              style: TextStyle(color: Theme.of(context).colorScheme.error),
            ),
            const SizedBox(height: 16),
          ],
          TextFormField(
            key: const ValueKey('sign-up-name'),
            controller: _nameController,
            decoration: InputDecoration(
              label: AutospacedText(messages.signUpNameLabel),
              helper: AutospacedText(messages.signUpNameHelp),
              helperMaxLines: 4,
              border: const OutlineInputBorder(),
            ),
            autofillHints: const [AutofillHints.name],
            textInputAction: TextInputAction.next,
            errorBuilder: (context, error) => AutospacedText(error),
            validator: (value) => validateDisplayName(messages, value ?? ''),
          ),
          const SizedBox(height: 16),
          TextFormField(
            key: const ValueKey('sign-up-email'),
            controller: _emailController,
            decoration: InputDecoration(
              label: AutospacedText(messages.authEmailLabel),
              border: const OutlineInputBorder(),
            ),
            keyboardType: TextInputType.emailAddress,
            autocorrect: false,
            autofillHints: const [AutofillHints.newUsername],
            textInputAction: TextInputAction.next,
            errorBuilder: (context, error) => AutospacedText(error),
            // The API also refuses a password that is this address, so one it
            // refused may be fine beside another address.
            onChanged: (_) => _refusedPassword = null,
            validator: (value) => validateAuthEmail(messages, value ?? ''),
          ),
          const SizedBox(height: 16),
          PasswordField(
            key: const ValueKey('sign-up-password'),
            controller: _passwordController,
            label: messages.authPasswordLabel,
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
            key: const ValueKey('sign-up-password-confirm'),
            controller: _confirmController,
            label: messages.signUpPasswordConfirmLabel,
            autofillHints: const [AutofillHints.newPassword],
            textInputAction: TextInputAction.done,
            validator: (value) => validatePasswordConfirmation(
              messages,
              value ?? '',
              password: _passwordController.text,
            ),
            onFieldSubmitted: (_) => unawaited(_submit()),
          ),
          if (_requirements?.ageVerification == AgeVerification.checked)
            BirthDateField(
              date: _birthDate,
              onPick: () => unawaited(_pickBirthDate()),
              onClear: () => setState(() => _birthDate = null),
            ),
          if (_requirements?.legalPages case final pages? when pages.isNotEmpty)
            // Keyed by the versions, so pages that changed are asked about
            // with the box cleared.
            ConsentField(
              key: ValueKey(pages.map((page) => page.versionId).join(',')),
              pages: pages,
            ),
          const SizedBox(height: 24),
          FilledButton(
            key: const ValueKey('sign-up-submit'),
            onPressed: _submitting ? null : () => unawaited(_submit()),
            child: _submitting
                ? const SizedBox.square(
                    dimension: 20,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : AutospacedText(messages.signUpSubmit),
          ),
          const SizedBox(height: 24),
          AutospacedText(
            messages.signUpHaveAccount,
            style: Theme.of(context).textTheme.bodySmall,
          ),
          const SizedBox(height: 8),
          OutlinedButton(
            key: const ValueKey('sign-up-to-sign-in'),
            onPressed: () => replaceScreen(
              context,
              AppRoutes.signInPath(returnTo: widget.returnTo),
            ),
            child: AutospacedText(messages.commonSignIn),
          ),
        ],
      ),
    );
  }

  String _failureCopy(AppMessages messages, AuthFailureKind failure) {
    return switch (failure) {
      AuthFailureKind.emailRefused => messages.authErrorsEmailRefused,
      AuthFailureKind.emailDisposableDomain =>
        messages.authErrorsEmailDisposableDomain,
      _ => authFailureCopy(messages, failure, messages.signUpFailed),
    };
  }
}

/// What the reader is told once the API has taken the sign-up: which address
/// the link went to, and the way to another one.
class _SignUpPending extends StatefulWidget {
  const _SignUpPending({required this.email, required this.returnTo});

  final String email;

  /// [SignUpScreen.returnTo].
  final String? returnTo;

  @override
  State<_SignUpPending> createState() => _SignUpPendingState();
}

class _SignUpPendingState extends State<_SignUpPending> {
  var _resending = false;

  /// What the last resend did, `null` before the reader has asked for one.
  AuthFailureKind? _failure;
  var _resent = false;

  Future<void> _resend() async {
    if (_resending) {
      return;
    }
    final auth = AuthScope.of(context);
    setState(() {
      _resending = true;
      _failure = null;
      _resent = false;
    });
    AuthFailureKind? failure;
    try {
      await auth.requestEmailVerification(widget.email);
    } on AuthFailure catch (error) {
      failure = error.kind;
    } on Exception {
      failure = AuthFailureKind.unexpected;
    }
    if (!mounted) {
      return;
    }
    setState(() {
      _resending = false;
      _failure = failure;
      _resent = failure == null;
    });
  }

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    final theme = Theme.of(context);
    final failure = _failure;
    return Column(
      key: const ValueKey('sign-up-pending'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        AutospacedText(messages.signUpPendingSent),
        const SizedBox(height: 8),
        AutospacedText(
          messages.authSentTo(email: widget.email),
          key: const ValueKey('sign-up-pending-email'),
          style: theme.textTheme.bodyMedium,
        ),
        const SizedBox(height: 8),
        AutospacedText(
          messages.authCheckSpam,
          style: theme.textTheme.bodySmall,
        ),
        if (_resent) ...[
          const SizedBox(height: 16),
          AutospacedText(
            messages.authVerificationSent,
            key: const ValueKey('sign-up-pending-resent'),
          ),
        ],
        if (failure != null) ...[
          const SizedBox(height: 16),
          AutospacedText(
            _resendFailureCopy(messages, failure),
            key: const ValueKey('sign-up-pending-error'),
            style: TextStyle(color: theme.colorScheme.error),
          ),
        ],
        const SizedBox(height: 24),
        OutlinedButton(
          key: const ValueKey('sign-up-pending-resend'),
          onPressed: _resending ? null : () => unawaited(_resend()),
          child: _resending
              ? const SizedBox.square(
                  dimension: 20,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              : AutospacedText(messages.authResendVerification),
        ),
        const SizedBox(height: 16),
        FilledButton(
          key: const ValueKey('sign-up-pending-sign-in'),
          onPressed: () => replaceScreen(
            context,
            AppRoutes.signInPath(returnTo: widget.returnTo),
          ),
          child: AutospacedText(messages.commonSignIn),
        ),
      ],
    );
  }

  String _resendFailureCopy(AppMessages messages, AuthFailureKind failure) {
    return authFailureCopy(messages, failure, messages.authResendFailed);
  }
}
