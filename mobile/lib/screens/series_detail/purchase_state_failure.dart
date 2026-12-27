import 'package:material_ui/material_ui.dart';
import 'package:publira/typography/autospaced_text.dart';

/// Why a purchase that depends on what the reader holds is not offered: the
/// read of it failed.
class PurchaseStateFailure extends StatelessWidget {
  const PurchaseStateFailure({super.key, required this.message});

  final String message;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: AutospacedText(
        message,
        style: theme.textTheme.bodyMedium?.copyWith(
          color: theme.colorScheme.error,
        ),
      ),
    );
  }
}
