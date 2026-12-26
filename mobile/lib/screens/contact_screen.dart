import 'dart:async';
import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/auth/auth_scope.dart';
import 'package:publira/contact/contact_failure.dart';
import 'package:publira/contact/contact_repository.dart';
import 'package:publira/forms/email_input.dart';
import 'package:publira/l10n/formatting.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/layout/window_width.dart';
import 'package:publira/router.dart';
import 'package:publira/typography/autospaced_text.dart';

/// A message to the people who run the tenant, sent through
/// `ContactService/SubmitContactMessage`.
///
/// A guest can send one too, since a reader who cannot sign in is one of the
/// people who needs to reach the tenant.
class ContactScreen extends StatefulWidget {
  const ContactScreen({super.key});

  /// The limits `SubmitContactMessage` enforces, counted the way it counts
  /// them: the address in bytes and the subject and message in code points.
  static const maxReplyToBytes = 254;
  static const maxSubjectLength = 200;
  static const maxBodyLength = 4000;

  @override
  State<ContactScreen> createState() => _ContactScreenState();
}

class _ContactScreenState extends State<ContactScreen> {
  final _formKey = GlobalKey<FormState>();
  final _emailController = TextEditingController();
  final _subjectController = TextEditingController();
  final _bodyController = TextEditingController();

  var _started = false;
  var _submitting = false;
  var _sent = false;

  /// The code that names the sent message, empty when the server gave none.
  var _reference = '';

  /// Why the last attempt failed, rendered in the current locale on each
  /// build rather than as the copy of the locale it failed under.
  ContactFailureKind? _failure;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_started) {
      return;
    }
    _started = true;
    unawaited(_fillEmail());
  }

  @override
  void dispose() {
    _emailController.dispose();
    _subjectController.dispose();
    _bodyController.dispose();
    super.dispose();
  }

  /// Offers a signed-in reader the address their account holds, unless they
  /// have started typing one of their own.
  Future<void> _fillEmail() async {
    final auth = AuthScope.of(context);
    if (!auth.isSignedIn) {
      return;
    }
    final String email;
    try {
      email = await auth.readEmail();
    } on Exception {
      // The reader can still type the address themselves.
      return;
    }
    if (!mounted || _emailController.text.isNotEmpty) {
      return;
    }
    _emailController.text = email;
  }

  Future<void> _submit() async {
    if (_submitting || !(_formKey.currentState?.validate() ?? false)) {
      return;
    }
    final repository = ContactScope.maybeOf(context);
    if (repository == null) {
      setState(() => _failure = ContactFailureKind.unexpected);
      return;
    }
    setState(() {
      _submitting = true;
      _failure = null;
    });
    ContactFailureKind? failure;
    var reference = '';
    try {
      reference = await repository.submit(
        replyToEmail: _emailController.text.trim(),
        subject: _subjectController.text.trim(),
        body: _bodyController.text.trim(),
      );
    } on ContactFailure catch (error) {
      failure = error.kind;
    } on Exception {
      failure = ContactFailureKind.unexpected;
    }
    if (!mounted) {
      return;
    }
    // A refusal leaves every field as the reader wrote it.
    setState(() {
      _submitting = false;
      _failure = failure;
      _sent = failure == null;
      _reference = reference;
    });
  }

  Future<void> _copyReference(String copied) async {
    final messenger = ScaffoldMessenger.of(context);
    await Clipboard.setData(ClipboardData(text: _reference));
    messenger.showSnackBar(SnackBar(content: AutospacedText(copied)));
  }

  void _close() {
    if (context.canPop()) {
      context.pop();
    } else {
      context.go(AppRoutes.account);
    }
  }

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    return Scaffold(
      appBar: AppBar(title: AutospacedText(messages.contactTitle)),
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: ReadableWidth(
            child: _sent ? _buildSent(messages) : _buildForm(messages),
          ),
        ),
      ),
    );
  }

  Widget _buildSent(AppMessages messages) {
    final textTheme = Theme.of(context).textTheme;
    return Column(
      key: const ValueKey('contact-sent'),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        AutospacedText(
          messages.contactSentHeading,
          style: textTheme.titleLarge,
        ),
        const SizedBox(height: 8),
        AutospacedText(messages.contactSentDescription),
        if (_reference.isNotEmpty) ...[
          const SizedBox(height: 24),
          AutospacedText(
            messages.contactSentReferenceLabel,
            style: textTheme.labelLarge,
          ),
          const SizedBox(height: 4),
          AutospacedText(
            _reference,
            key: const ValueKey('contact-reference'),
            style: textTheme.bodyLarge?.copyWith(
              fontFamily: 'monospace',
              letterSpacing: 1,
            ),
          ),
          const SizedBox(height: 4),
          AutospacedText(
            messages.contactSentReferenceHelp,
            style: textTheme.bodySmall,
          ),
          const SizedBox(height: 8),
          OutlinedButton.icon(
            key: const ValueKey('contact-reference-copy'),
            icon: const Icon(Icons.copy),
            onPressed: () =>
                unawaited(_copyReference(messages.contactSentReferenceCopied)),
            label: AutospacedText(messages.contactSentReferenceCopy),
          ),
        ],
        const SizedBox(height: 24),
        FilledButton(
          key: const ValueKey('contact-done'),
          onPressed: _close,
          child: AutospacedText(messages.contactDone),
        ),
      ],
    );
  }

  Widget _buildForm(AppMessages messages) {
    final failure = _failure;
    return Form(
      key: _formKey,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          AutospacedText(messages.contactDescription),
          const SizedBox(height: 24),
          if (failure != null) ...[
            AutospacedText(
              _failureCopy(messages, failure),
              key: const ValueKey('contact-error'),
              style: TextStyle(color: Theme.of(context).colorScheme.error),
            ),
            const SizedBox(height: 16),
          ],
          TextFormField(
            key: const ValueKey('contact-email'),
            controller: _emailController,
            decoration: InputDecoration(
              label: AutospacedText(messages.contactEmailLabel),
              helper: AutospacedText(messages.contactEmailHelp),
              border: const OutlineInputBorder(),
            ),
            keyboardType: TextInputType.emailAddress,
            autocorrect: false,
            autofillHints: const [AutofillHints.email],
            textInputAction: TextInputAction.next,
            errorBuilder: (context, error) => AutospacedText(error),
            validator: (value) => _validateEmail(messages, value ?? ''),
          ),
          const SizedBox(height: 16),
          TextFormField(
            key: const ValueKey('contact-subject'),
            controller: _subjectController,
            decoration: InputDecoration(
              label: AutospacedText(messages.contactSubjectLabel),
              border: const OutlineInputBorder(),
            ),
            textInputAction: TextInputAction.next,
            errorBuilder: (context, error) => AutospacedText(error),
            validator: (value) =>
                (value ?? '').trim().runes.length >
                    ContactScreen.maxSubjectLength
                ? messages.contactSubjectTooLong(
                    max: messages.formatInteger(ContactScreen.maxSubjectLength),
                  )
                : null,
          ),
          const SizedBox(height: 16),
          TextFormField(
            key: const ValueKey('contact-body'),
            controller: _bodyController,
            decoration: InputDecoration(
              label: AutospacedText(messages.contactBodyLabel),
              border: const OutlineInputBorder(),
              alignLabelWithHint: true,
            ),
            keyboardType: TextInputType.multiline,
            minLines: 6,
            maxLines: null,
            errorBuilder: (context, error) => AutospacedText(error),
            validator: (value) => _validateBody(messages, value ?? ''),
          ),
          const SizedBox(height: 24),
          FilledButton(
            key: const ValueKey('contact-submit'),
            onPressed: _submitting ? null : _submit,
            child: _submitting
                ? const SizedBox.square(
                    dimension: 20,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : AutospacedText(messages.contactSubmit),
          ),
        ],
      ),
    );
  }

  String? _validateEmail(AppMessages messages, String value) {
    final email = value.trim();
    if (email.isEmpty) {
      return messages.contactEmailRequired;
    }
    if (utf8.encode(email).length > ContactScreen.maxReplyToBytes) {
      return messages.contactEmailTooLong;
    }
    if (!emailShape.hasMatch(email)) {
      return messages.contactEmailInvalid;
    }
    return null;
  }

  String? _validateBody(AppMessages messages, String value) {
    final body = value.trim();
    if (body.isEmpty) {
      return messages.contactBodyRequired;
    }
    if (body.runes.length > ContactScreen.maxBodyLength) {
      return messages.contactBodyTooLong(
        max: messages.formatInteger(ContactScreen.maxBodyLength),
      );
    }
    return null;
  }

  String _failureCopy(AppMessages messages, ContactFailureKind failure) {
    return switch (failure) {
      ContactFailureKind.network => messages.errorsRpcUnavailable,
      ContactFailureKind.invalid => messages.errorsRpcInvalidArgument,
      ContactFailureKind.rateLimited => messages.errorsRpcRateLimited,
      ContactFailureKind.duplicate => messages.contactSubmitDuplicate,
      ContactFailureKind.unexpected => messages.contactSubmitFailed,
    };
  }
}
