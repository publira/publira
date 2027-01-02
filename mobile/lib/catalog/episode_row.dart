import 'package:material_ui/material_ui.dart';
import 'package:publira/catalog/episode_cover.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/router.dart';
import 'package:publira/typography/autospaced_text.dart';

/// What a row calls [episode]: its number, and its title when it has one.
String episodeRowTitle(AppMessages messages, EpisodeItem episode) => [
  messages.commonEpisodeNumber(number: episode.orderIndex),
  if (episode.title.isNotEmpty) episode.title,
].join(' ');

/// An episode in a list drawn from many series: a row that opens the episode,
/// naming the series it belongs to, and [trailing] beside it, which offers the
/// way to the series.
class EpisodeRow extends StatelessWidget {
  const EpisodeRow({
    super.key,
    required this.series,
    required this.episode,
    required this.detail,
    this.marks,
    this.finished = false,
    required this.trailing,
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

  /// What stands beside the row, as wide as one icon button: the title has
  /// little room left next to the cover on a phone.
  final Widget trailing;

  /// Opens the location of the episode.
  final void Function(String location) onOpen;

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    final detail = this.detail;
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
      title: AutospacedText(
        episodeRowTitle(messages, episode),
        locale: episode.textLocale,
      ),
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
      trailing: trailing,
      onTap: () => onOpen(AppRoutes.episodeViewerPath(series.id, episode.id)),
    );
  }
}
