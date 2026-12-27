import 'dart:async';

import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/auth/account_confirmation.dart';
import 'package:publira/auth/account_confirmation_form.dart';
import 'package:publira/auth/auth_failure.dart';
import 'package:publira/auth/auth_failure_copy.dart';
import 'package:publira/auth/auth_scope.dart';
import 'package:publira/auth/deletion_consequences.dart';
import 'package:publira/auth/identity_provider.dart';
import 'package:publira/auth/passkey.dart';
import 'package:publira/auth/provider_sign_in.dart';
import 'package:publira/auth/signed_out_notice.dart';
import 'package:publira/coins/coin_repository.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/layout/window_width.dart';
import 'package:publira/offline/offline_scope.dart';
import 'package:publira/purchase/purchase_repository.dart';
import 'package:publira/router.dart';
import 'package:publira/typography/autospaced_text.dart';

/// Deletes the signed-in account through `AuthService/DeleteMe`.
///
/// The form comes with what the reader loses by it — their plan, their coins,
/// what they bought, what this device saved for them, and their reading
/// records — and is not shown before that has been read.
///
/// Nothing is sent until the reader has confirmed who they are and then said
/// yes a second time, because the deletion cannot be undone: with the
/// account's password, or, for an account without one, with one of its
/// passkeys or a fresh sign-in to a provider linked to it. Once it has gone
/// through the device is signed out, which also stops its notification token,
/// and the reader lands on the catalog.
class DeleteAccountScreen extends StatefulWidget {
  const DeleteAccountScreen({super.key});

  @override
  State<DeleteAccountScreen> createState() => _DeleteAccountScreenState();
}

class _DeleteAccountScreenState extends State<DeleteAccountScreen> {
  final _formKey = GlobalKey<FormState>();

  var _submitting = false;
  ConfirmationFailure? _failure;

  /// How the account confirms the deletion, `null` until it has been read.
  AccountConfirmation? _confirmation;
  var _loadFailed = false;

  /// What the reader loses with the account, set before [_confirmation] is.
  DeletionConsequences _consequences = const DeletionConsequences();
  var _consequenceReads = 0;

  /// The locale the tenant's word for its coins was last read in.
  String? _locale;

  var _openingStore = false;

  /// Whether the store's subscriptions were opened since the plan was last
  /// read, so the reader's return to the app reads it again.
  var _storeOpened = false;

  late final AppLifecycleListener _lifecycle;

  @override
  void initState() {
    super.initState();
    _lifecycle = AppLifecycleListener(onResume: _resumed);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final locale = Localizations.localeOf(context).toLanguageTag();
    if (locale == _locale) {
      return;
    }
    final started = _locale != null;
    _locale = locale;
    unawaited(started ? _readConsequences() : _load());
  }

  void _resumed() {
    if (_storeOpened) {
      unawaited(_readConsequences());
    }
  }

  @override
  void dispose() {
    _lifecycle.dispose();
    super.dispose();
  }

  /// Reads what the reader loses with the account.
  Future<void> _readConsequences() async {
    final session = AuthScope.of(context).session;
    if (session == null) {
      return;
    }
    final read = ++_consequenceReads;
    _storeOpened = false;
    final consequences = await DeletionConsequences.read(
      purchase: PurchaseScope.repositoryOf(context),
      coins: CoinScope.maybeOf(context),
      library: OfflineScope.maybeOf(context),
      readerId: session.userPublicId,
      locale: _locale!,
    );
    if (!mounted || read != _consequenceReads) {
      return;
    }
    setState(() {
      _consequences = consequences;
    });
  }

  /// Opens the store's page of the reader's subscriptions, where they cancel
  /// a plan the deletion leaves running.
  Future<void> _manageSubscription(InAppPurchaseStore store) async {
    final purchase = PurchaseScope.maybeOf(context);
    if (purchase == null || _openingStore) {
      return;
    }
    final messenger = ScaffoldMessenger.of(context);
    final messages = AppMessages.of(context);
    setState(() {
      _openingStore = true;
    });
    try {
      if (await purchase.openStoreSubscriptions(
        store,
        _consequences.storeProductId,
      )) {
        _storeOpened = true;
      } else {
        messenger.showSnackBar(
          SnackBar(
            content: AutospacedText(messages.accountManageSubscriptionFailed),
          ),
        );
      }
    } finally {
      if (mounted) {
        setState(() {
          _openingStore = false;
        });
      }
    }
  }

  /// Reads what the reader loses, whether the account has a password and,
  /// where it has none, whether this device confirms with one of its passkeys
  /// and which of its linked providers it can sign in with.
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
    final consequences = _readConsequences();
    AccountConfirmation confirmation;
    try {
      confirmation = await AccountConfirmation.read(auth, signIn, passkeys);
    } on Exception {
      if (mounted) {
        setState(() {
          _loadFailed = true;
        });
      }
      return;
    }
    await consequences;
    if (!mounted) {
      return;
    }
    setState(() {
      _confirmation = confirmation;
    });
  }

  /// Asks a second time, then deletes the account with [method] and leaves for
  /// the catalog once it has gone through.
  Future<void> _submit(ConfirmationMethod method) async {
    if (_submitting || !(_formKey.currentState?.validate() ?? false)) {
      return;
    }
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) {
        final messages = AppMessages.of(context);
        return AlertDialog(
          key: const ValueKey('delete-account-confirm'),
          title: AutospacedText(messages.deleteAccountConfirmTitle),
          content: AutospacedText(messages.deleteAccountConfirmDescription),
          actions: [
            TextButton(
              key: const ValueKey('delete-account-cancel'),
              onPressed: () => Navigator.of(context).pop(false),
              child: AutospacedText(messages.commonCancel),
            ),
            FilledButton(
              key: const ValueKey('delete-account-confirm-delete'),
              style: FilledButton.styleFrom(
                backgroundColor: Theme.of(context).colorScheme.error,
                foregroundColor: Theme.of(context).colorScheme.onError,
              ),
              onPressed: () => Navigator.of(context).pop(true),
              child: AutospacedText(messages.deleteAccountConfirm),
            ),
          ],
        );
      },
    );
    if (confirmed != true || !mounted) {
      return;
    }
    final auth = AuthScope.of(context);
    final messenger = ScaffoldMessenger.of(context);
    final router = GoRouter.of(context);
    final messages = AppMessages.of(context);
    setState(() {
      _submitting = true;
      _failure = null;
    });
    final result = await method.send(
      withPassword: (password) => auth.deleteAccount(password: password),
      withPasskey: auth.deleteAccountWithPasskey,
      withProvider: auth.deleteAccountWithProvider,
    );
    if (result is ConfirmationAccepted) {
      messenger.showSnackBar(
        SnackBar(content: AutospacedText(messages.deleteAccountDeleted)),
      );
      router.go(AppRoutes.catalog);
      return;
    }
    if (!mounted) {
      return;
    }
    setState(() {
      _submitting = false;
      _failure = result is ConfirmationFailure ? result : null;
    });
  }

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    final signedIn = AuthScope.of(context).isSignedIn;
    return Scaffold(
      appBar: AppBar(title: AutospacedText(messages.deleteAccountTitle)),
      body: SafeArea(
        // A deletion that has just gone through signs out before the screen
        // is left, which is not the signed-out state the notice is for.
        child: !signedIn && !_submitting
            ? const SignedOutNotice()
            : SingleChildScrollView(
                padding: const EdgeInsets.all(24),
                child: ReadableWidth(
                  child: switch (_confirmation) {
                    _ when _loadFailed => _loadError(messages),
                    null => const Center(child: CircularProgressIndicator()),
                    final confirmation => _form(messages, confirmation),
                  },
                ),
              ),
      ),
    );
  }

  Widget _form(AppMessages messages, AccountConfirmation confirmation) {
    final failure = _failure;
    final colors = Theme.of(context).colorScheme;
    final error = failure == null
        ? null
        : AutospacedText(
            _failureCopy(messages, failure),
            key: const ValueKey('delete-account-error'),
            style: TextStyle(color: colors.error),
          );
    return Form(
      key: _formKey,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          AutospacedText(messages.deleteAccountDescription),
          const SizedBox(height: 16),
          _consequenceList(),
          const SizedBox(height: 24),
          if (confirmation.providers == null && error != null) ...[
            error,
            const SizedBox(height: 16),
          ],
          AccountConfirmationForm(
            confirmation: confirmation,
            busy: _submitting,
            passwordKey: const ValueKey('delete-account-password'),
            passwordLabel: messages.deleteAccountPasswordLabel,
            submitKey: const ValueKey('delete-account-submit'),
            submitLabel: messages.deleteAccountSubmit,
            signInKeyPrefix: 'delete-account-with-',
            passkeyLabel: messages.deleteAccountWithPasskey,
            providerLabel: (provider) => switch (provider) {
              IdentityProvider.apple => messages.deleteAccountWithApple,
              IdentityProvider.google => messages.deleteAccountWithGoogle,
              IdentityProvider.microsoft => messages.deleteAccountWithMicrosoft,
            },
            signInNote: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                AutospacedText(switch ((
                  confirmation.passkey,
                  confirmation.linked.isNotEmpty,
                )) {
                  (true, true) =>
                    messages.deleteAccountConfirmWithPasskeyOrProvider,
                  (true, false) => messages.deleteAccountConfirmWithPasskey,
                  (false, true) => messages.deleteAccountConfirmWithProvider,
                  (false, false) => messages.deleteAccountNoProvider,
                }, key: const ValueKey('delete-account-provider-note')),
                if (error != null) ...[const SizedBox(height: 16), error],
              ],
            ),
            buttonStyle: FilledButton.styleFrom(
              backgroundColor: colors.error,
              foregroundColor: colors.onError,
            ),
            onChosen: (method) => unawaited(_submit(method)),
          ),
        ],
      ),
    );
  }

  Widget _consequenceList() {
    final store = _consequences.billingStore;
    return DeletionConsequenceList(
      consequences: _consequences,
      offersStore: PurchaseScope.maybeOf(context) != null,
      onManageSubscription: store == null || _openingStore
          ? null
          : () => unawaited(_manageSubscription(store)),
    );
  }

  Widget _loadError(AppMessages messages) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        AutospacedText(
          messages.deleteAccountLoadFailed,
          key: const ValueKey('delete-account-load-error'),
        ),
        const SizedBox(height: 16),
        OutlinedButton(
          key: const ValueKey('delete-account-retry'),
          onPressed: () => unawaited(_load()),
          child: AutospacedText(messages.commonRetry),
        ),
      ],
    );
  }

  String _failureCopy(AppMessages messages, ConfirmationFailure failure) {
    return switch (failure) {
      ConfirmationRefused(:final refusal) => refusal.copy(messages),
      ConfirmationFailed(:final kind) => switch (kind) {
        AuthFailureKind.lastTenantAdmin =>
          messages.deleteAccountErrorsLastTenantAdmin,
        // The provider's token is all a deletion sends that the API refuses
        // this way: it is another account's, or did not verify.
        AuthFailureKind.invalidInput =>
          messages.stepConfirmationErrorsUnconfirmed,
        _ => authFailureCopy(messages, kind, messages.deleteAccountFailed),
      },
    };
  }
}
