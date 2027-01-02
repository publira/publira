import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:publira/auth/auth_scope.dart';
import 'package:publira/auth/auth_session.dart';
import 'package:publira/auth/passkey.dart';
import 'package:publira/auth/reader_icon_policy.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/layout/window_width.dart';
import 'package:publira/navigation/app_tabs.dart';
import 'package:publira/router.dart';
import 'package:publira/screens/account/account_birth_date_row.dart';
import 'package:publira/screens/account/account_coins_entry.dart';
import 'package:publira/screens/account/account_creator_pages_entry.dart';
import 'package:publira/screens/account/account_data_export_section.dart';
import 'package:publira/screens/account/account_icon_section.dart';
import 'package:publira/screens/account/account_link_entries.dart';
import 'package:publira/screens/account/account_link_row.dart';
import 'package:publira/screens/account/account_notification_settings_section.dart';
import 'package:publira/screens/account/account_plan_section.dart';
import 'package:publira/typography/autospaced_text.dart';

/// The signed-in reader, the settings of their account, and the way out of
/// that session.
///
/// The reader's icon is shown here and changed the way the tenant's
/// [ReaderIconChoice], read with the screen, allows.
class AccountScreen extends StatelessWidget {
  const AccountScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final session = AuthScope.of(context).session;
    return Scaffold(
      appBar: AppBar(
        title: AutospacedText(AppMessages.of(context).accountTitle),
      ),
      body: SafeArea(
        child: session == null
            ? const _SignedOutAccount()
            : _SignedInAccount(session: session),
      ),
    );
  }
}

/// What a guest gets: the way to sign in, and the rows that need no account.
class _SignedOutAccount extends StatelessWidget {
  const _SignedOutAccount();

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    return ReadableScrollPadding(
      builder: (context, padding) => ListView(
        padding: padding,
        children: [
          Padding(
            padding: const EdgeInsets.all(24),
            child: Column(
              children: [
                AutospacedText(messages.accountSignedOut),
                const SizedBox(height: 16),
                FilledButton(
                  key: const ValueKey('account-sign-in'),
                  onPressed: () => context.pushInTab(AppRoutes.signIn),
                  child: AutospacedText(messages.commonSignIn),
                ),
              ],
            ),
          ),
          const Divider(height: 1),
          const AccountPagesEntry(),
          const AccountContactEntry(),
          const AccountLicensesEntry(),
        ],
      ),
    );
  }
}

/// The account of [session]'s reader.
///
/// Each section that reads something of the account is keyed by the reader, so
/// another account signing in reads its own rather than being shown the last
/// one's, and a change in flight for one is not reported on the other's screen.
/// Every key but the birth date's carries a name as well, so that no two
/// sections share one.
class _SignedInAccount extends StatelessWidget {
  const _SignedInAccount({required this.session});

  final AuthSession session;

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    final readerId = session.userPublicId;
    return ReadableScrollPadding(
      builder: (context, padding) => ListView(
        key: const ValueKey('account-list'),
        padding: padding,
        children: [
          AccountIconSection(
            key: ValueKey(('icon', readerId)),
            readerId: readerId,
            iconUrl: session.userIconUrl,
            iconPresetId: session.userIconPresetId,
          ),
          AccountLinkRow(
            key: const ValueKey('account-name'),
            title: messages.accountName,
            subtitle: session.userName.isEmpty
                ? messages.accountNameUnset
                : session.userName,
            location: AppRoutes.accountName,
          ),
          AccountPlanSection(key: ValueKey(('plan', readerId))),
          const AccountPurchasesEntry(),
          AccountCreatorPagesEntry(key: ValueKey(('creator-pages', readerId))),
          AccountCoinsEntry(key: ValueKey(('coins', readerId))),
          AccountLinkRow(
            key: const ValueKey('account-reading-history'),
            title: messages.readingHistoryTitle,
            subtitle: messages.readingHistoryAccountDescription,
            location: AppRoutes.accountReadingHistory,
          ),
          AccountLinkRow(
            key: const ValueKey('account-follow-updates'),
            title: messages.followUpdatesTitle,
            subtitle: messages.followUpdatesAccountDescription,
            location: AppRoutes.accountFollowUpdates,
          ),
          AccountBirthDateRow(key: ValueKey(readerId)),
          AccountLinkRow(
            key: const ValueKey('account-change-email'),
            title: messages.accountChangeEmail,
            location: AppRoutes.accountEmail,
          ),
          AccountLinkRow(
            key: const ValueKey('account-change-password'),
            title: messages.accountChangePassword,
            location: AppRoutes.accountPassword,
          ),
          AccountLinkRow(
            key: const ValueKey('account-linked-accounts'),
            title: messages.accountLinkedAccounts,
            location: AppRoutes.accountLinkedAccounts,
          ),
          // Only where the app has a passkey authenticator, which is where the
          // site's passkeys sign the reader in to it.
          if (PasskeyAuthenticatorScope.maybeOf(context) != null)
            AccountLinkRow(
              key: const ValueKey('account-passkeys'),
              title: messages.accountPasskeys,
              location: AppRoutes.accountPasskeys,
            ),
          AccountLinkRow(
            key: const ValueKey('account-multi-factor-authentication'),
            title: messages.accountTwoStepVerification,
            location: AppRoutes.accountTwoStepVerification,
          ),
          AccountNotificationSettingsSection(
            key: ValueKey(('notification-settings', readerId)),
          ),
          AccountDataExportSection(key: ValueKey(('data-export', readerId))),
          const AccountPagesEntry(),
          const AccountContactEntry(),
          const AccountLicensesEntry(),
          Padding(
            padding: const EdgeInsets.all(24),
            child: OutlinedButton(
              key: const ValueKey('account-sign-out'),
              onPressed: () => unawaited(AuthScope.of(context).signOut()),
              child: AutospacedText(messages.accountSignOut),
            ),
          ),
          const Divider(height: 1),
          ListTile(
            key: const ValueKey('account-delete'),
            title: AutospacedText(
              messages.accountDelete,
              style: TextStyle(color: Theme.of(context).colorScheme.error),
            ),
            trailing: const Icon(Icons.chevron_right),
            onTap: () => context.pushInTab(AppRoutes.accountDelete),
          ),
        ],
      ),
    );
  }
}
