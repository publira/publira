import 'package:material_ui/material_ui.dart';
import 'package:publira/catalog/episode_cover.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/router.dart';
import 'package:publira/typography/autospaced_text.dart';
import 'package:publira/typography/autospaced_tooltip.dart';

/// An episode in a list drawn from many series: a row that opens the episode,
/// naming the series it belongs to, and a button beside it that opens the
/// series.
class EpisodeRow extends StatelessWidget {
  const EpisodeRow({
    super.key,
    required this.series,
    required this.episode,
    required this.detail,
    this.marks,
    this.finished = false,
    required this.openSeriesKey,
    required this.openSeriesLabel,
    required this.onOpen,
  });

  final SeriesItem series;
  final EpisodeItem episode;

  /// Why the episode is in the list, such as when it was published, under the
  /// series title. `null` leaves it off.
  final String? detail;

  /// What the row says of the episode before it is opened, such as its price,
  /// under [detail]. `null` leaves it off.
  final Widget? marks;

  /// Whether the row steps back as one the reader has finished, so that the
  /// episodes still ahead are the ones that stand out. A list of finished
  /// episodes alone leaves it off.
  final bool finished;

  /// Names the button that opens the series.
  final ValueKey<String> openSeriesKey;
  final String openSeriesLabel;

  /// Opens the location of the episode or of the series.
  final void Function(String location) onOpen;

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    final detail = this.detail;
    final title = [
      messages.commonEpisodeNumber(number: episode.orderIndex),
      if (episode.title.isNotEmpty) episode.title,
    ].join(' ');
    return ListTile(
      isThreeLine: true,
      textColor: finished
          ? Theme.of(context).colorScheme.onSurfaceVariant
          : null,
      leading: EpisodeCover(
        episodeId: episode.id,
        variants: episode.eyeCatchVariants,
        seriesVariants: series.eyeCatchVariants,
        requestHeaders: series.imageRequestHeaders,
      ),
      title: AutospacedText(title, locale: episode.textLocale),
      // Two lines rather than one joined text: the title is set in the
      // language it was served in, and the line under it in the app's.
      subtitle: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          if (series.title.isNotEmpty)
            AutospacedText(series.title, locale: series.textLocale),
          if (detail != null) AutospacedText(detail),
          ?marks,
        ],
      ),
      trailing: AutospacedTooltip(
        message: openSeriesLabel,
        child: IconButton(
          key: openSeriesKey,
          icon: const Icon(Icons.library_books_outlined),
          onPressed: () => onOpen(AppRoutes.seriesDetailPath(series.id)),
        ),
      ),
      onTap: () => onOpen(AppRoutes.episodeViewerPath(series.id, episode.id)),
    );
  }
}
