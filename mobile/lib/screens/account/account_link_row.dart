import 'package:material_ui/material_ui.dart';
import 'package:publira/navigation/app_tabs.dart';
import 'package:publira/typography/autospaced_text.dart';

/// A row of the account screen that opens [location] on the tab's stack.
class AccountLinkRow extends StatelessWidget {
  const AccountLinkRow({
    super.key,
    required this.title,
    required this.location,
    this.subtitle,
  });

  final String title;
  final String? subtitle;
  final String location;

  @override
  Widget build(BuildContext context) {
    final subtitle = this.subtitle;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ListTile(
          title: AutospacedText(title),
          subtitle: subtitle == null ? null : AutospacedText(subtitle),
          trailing: const Icon(Icons.chevron_right),
          onTap: () => context.pushInTab(location),
        ),
        const Divider(height: 1),
      ],
    );
  }
}
