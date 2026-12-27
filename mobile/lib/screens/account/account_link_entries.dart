import 'package:material_ui/material_ui.dart';
import 'package:publira/contact/contact_repository.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/pages/page_repository.dart';
import 'package:publira/purchase/purchase_repository.dart';
import 'package:publira/router.dart';
import 'package:publira/screens/account/account_link_row.dart';

/// The way to every episode the reader has bought, which the API keeps for
/// the account, apart from the downloads the library keeps for this device.
///
/// A build carrying no [PurchaseScope] sells nothing, so the row is left out.
class AccountPurchasesEntry extends StatelessWidget {
  const AccountPurchasesEntry({super.key});

  @override
  Widget build(BuildContext context) {
    if (PurchaseScope.repositoryOf(context) == null) {
      return const SizedBox.shrink();
    }
    final messages = AppMessages.of(context);
    return AccountLinkRow(
      key: const ValueKey('account-purchases'),
      title: messages.purchasesTitle,
      subtitle: messages.purchasesAccountDescription,
      location: AppRoutes.accountPurchases,
    );
  }
}

/// The way to the pages the storefront's footer lists, so a reader can
/// reread the terms they agreed to, for a guest as much as for a signed-in
/// reader.
///
/// A build carrying no [PageScope] has no pages to read, so the row is left
/// out.
class AccountPagesEntry extends StatelessWidget {
  const AccountPagesEntry({super.key});

  @override
  Widget build(BuildContext context) {
    if (PageScope.maybeOf(context) == null) {
      return const SizedBox.shrink();
    }
    final messages = AppMessages.of(context);
    return AccountLinkRow(
      key: const ValueKey('account-pages'),
      title: messages.accountPages,
      subtitle: messages.accountPagesDescription,
      location: AppRoutes.accountPages,
    );
  }
}

/// The way to a message for the people who run the tenant, for a guest as
/// much as for a signed-in reader.
///
/// A build carrying no [ContactScope] has nowhere to send one, so the row is
/// left out.
class AccountContactEntry extends StatelessWidget {
  const AccountContactEntry({super.key});

  @override
  Widget build(BuildContext context) {
    if (ContactScope.maybeOf(context) == null) {
      return const SizedBox.shrink();
    }
    final messages = AppMessages.of(context);
    return AccountLinkRow(
      key: const ValueKey('account-contact'),
      title: messages.accountContact,
      subtitle: messages.accountContactDescription,
      location: AppRoutes.accountContact,
    );
  }
}

/// The way to the licenses of Publira and of the packages the app is built
/// from, which whoever is handed a copy of the app is owed, signed in or not.
class AccountLicensesEntry extends StatelessWidget {
  const AccountLicensesEntry({super.key});

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    return AccountLinkRow(
      key: const ValueKey('account-licenses'),
      title: messages.accountLicenses,
      subtitle: messages.accountLicensesDescription,
      location: AppRoutes.accountLicenses,
    );
  }
}
