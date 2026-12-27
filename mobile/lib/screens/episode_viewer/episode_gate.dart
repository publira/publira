import 'package:material_ui/material_ui.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/models/episode_detail.dart';
import 'package:publira/navigation/app_tabs.dart';
import 'package:publira/router.dart';
import 'package:publira/typography/autospaced_text.dart';
import 'package:publira/viewer/episode_gate_frame.dart';
import 'package:publira/viewer/episode_reader.dart';

/// A gate drawn over [detail]'s blurred opening pages, or, [afterPreview], on
/// the reader's dark screen past the preview pages, where the reader has just
/// seen those pages whole and the controls are drawn over its bottom.
class EpisodeGate extends StatelessWidget {
  const EpisodeGate({
    super.key,
    required this.detail,
    required this.message,
    this.afterPreview = false,
    this.badge,
    this.title,
    this.notice,
    this.actions = const [],
    this.footer,
  });

  final EpisodeDetail detail;
  final String message;
  final bool afterPreview;
  final Widget? badge;
  final String? title;
  final Widget? notice;
  final List<Widget> actions;
  final Widget? footer;

  @override
  Widget build(BuildContext context) {
    return EpisodeGateFrame(
      previewImages: afterPreview ? const [] : detail.previewImages,
      previewHeaders: detail.previewImageRequestHeaders,
      readingDirection: detail.readingDirection,
      bottomInset: afterPreview ? readerControlsClearance : 0,
      badge: badge,
      title: title,
      message: message,
      notice: notice,
      actions: actions,
      footer: footer,
    );
  }
}

/// The way from a gate back to the series the episode is of.
class GateSeriesButton extends StatelessWidget {
  const GateSeriesButton({super.key, required this.seriesId});

  final String seriesId;

  @override
  Widget build(BuildContext context) {
    return OutlinedButton(
      key: const ValueKey('episode-gate-series'),
      onPressed: () => context.goInTab(AppRoutes.seriesDetailPath(seriesId)),
      child: AutospacedText(AppMessages.of(context).viewerBackToSeries),
    );
  }
}
