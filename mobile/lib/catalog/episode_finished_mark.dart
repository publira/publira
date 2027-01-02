import 'package:material_ui/material_ui.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/typography/autospaced_text.dart';

/// The mark on an episode row this reader has finished, in words as well as
/// ink, so a screen reader says it too.
class EpisodeFinishedMark extends StatelessWidget {
  const EpisodeFinishedMark({super.key});

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        const Icon(Icons.check_circle_outline, size: 16),
        const SizedBox(width: 4),
        AutospacedText(AppMessages.of(context).seriesEpisodeFinished),
      ],
    );
  }
}
