import 'dart:async';
import 'package:material_ui/material_ui.dart';
import 'package:publira/creator/creator_failure.dart';
import 'package:publira/creator/creator_repository.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/router.dart';
import 'package:publira/screens/account/account_link_row.dart';

/// The way to the pages of the Authors the reader's account is linked to,
/// the app's counterpart of the site's My Page link to them.
///
/// Shown only where there is something behind it: the tenant shows its
/// Authors their pages, and the account is linked to at least one. A tenant
/// with the pages off is not asked for the reader's Authors at all, and a
/// read that fails leaves the row out, as it would for a reader with none.
/// Left out as well in a build carrying no [CreatorScope].
class AccountCreatorPagesEntry extends StatefulWidget {
  const AccountCreatorPagesEntry({super.key});

  @override
  State<AccountCreatorPagesEntry> createState() =>
      _AccountCreatorPagesEntryState();
}

class _AccountCreatorPagesEntryState extends State<AccountCreatorPagesEntry> {
  var _shown = false;
  var _started = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (_started) {
      return;
    }
    _started = true;
    final repository = CreatorScope.maybeOf(context);
    if (repository != null) {
      unawaited(_read(repository));
    }
  }

  Future<void> _read(CreatorRepository repository) async {
    var shown = false;
    try {
      shown =
          await repository.pagesEnabled() &&
          (await repository.listMyCreators()).creators.isNotEmpty;
    } on CreatorFailure {
      return;
    }
    if (mounted && shown) {
      setState(() => _shown = true);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (!_shown) {
      return const SizedBox.shrink();
    }
    final messages = AppMessages.of(context);
    return AccountLinkRow(
      key: const ValueKey('account-creator-pages'),
      title: messages.creatorPagesTitle,
      subtitle: messages.creatorPagesAccountDescription,
      location: AppRoutes.accountCreatorPages,
    );
  }
}
