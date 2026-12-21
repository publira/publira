import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/links/link_scope.dart';
import 'package:publira/tenant/app_support.dart';
import 'package:publira/typography/autospaced_text.dart';

/// What the app shows in place of every screen while the install does not
/// serve the release it was built from: that the reader has to update it, and
/// the way to the store listing where they do.
class AppUpdateScreen extends StatelessWidget {
  const AppUpdateScreen({super.key, required this.support});

  final AppSupport support;

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    final theme = Theme.of(context);
    final listing = support.storeListing;
    final browser = LinkScope.maybeOf(context)?.browser;
    return Scaffold(
      key: const ValueKey('app-update'),
      body: SafeArea(
        child: Center(
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                AutospacedText(
                  messages.appUpdateTitle,
                  style: theme.textTheme.titleLarge,
                  textAlign: TextAlign.center,
                ),
                const SizedBox(height: 12),
                AutospacedText(
                  messages.appUpdateDescription,
                  textAlign: TextAlign.center,
                ),
                const SizedBox(height: 12),
                AutospacedText(
                  messages.appUpdateDownloads,
                  style: theme.textTheme.bodySmall,
                  textAlign: TextAlign.center,
                ),
                if (listing != null && browser != null) ...[
                  const SizedBox(height: 24),
                  FilledButton(
                    key: const ValueKey('app-update-open-store'),
                    onPressed: () => unawaited(_open(context, listing)),
                    child: AutospacedText(messages.appUpdateOpenStore),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }

  Future<void> _open(BuildContext context, Uri listing) async {
    final browser = LinkScope.maybeOf(context)?.browser;
    final messenger = ScaffoldMessenger.of(context);
    final failed = AppMessages.of(context).commonOpenLinkFailed;
    bool opened;
    try {
      opened = await browser?.open(listing) ?? false;
    } on Object {
      // url_launcher throws on an Android device with nothing to open it.
      opened = false;
    }
    if (!opened) {
      messenger.showSnackBar(SnackBar(content: AutospacedText(failed)));
    }
  }
}
