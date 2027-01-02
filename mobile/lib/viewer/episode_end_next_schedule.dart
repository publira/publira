import 'package:material_ui/material_ui.dart';
import 'package:publira/catalog/catalog_repository.dart';
import 'package:publira/catalog/one_off_read.dart';
import 'package:publira/l10n/formatting.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/typography/autospaced_text.dart';

/// When the next episode of the series [seriesId] names is to be published,
/// with the space above it, on the reader's black.
///
/// The time comes with the series, which the episode's own read does not
/// answer. Nothing is drawn while it is on its way, when none is scheduled, or
/// when the series could not be read.
class EpisodeEndNextSchedule extends StatefulWidget {
  const EpisodeEndNextSchedule({super.key, required this.seriesId});

  /// The public id of the series.
  final String seriesId;

  @override
  State<EpisodeEndNextSchedule> createState() => _EpisodeEndNextScheduleState();
}

class _EpisodeEndNextScheduleState extends State<EpisodeEndNextSchedule> {
  late Future<SeriesDetail?> _future;
  CatalogRepository? _catalog;
  String? _locale;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final catalog = CatalogScope.of(context);
    final locale = Localizations.localeOf(context).toLanguageTag();
    if (identical(catalog, _catalog) && locale == _locale) {
      return;
    }
    _catalog = catalog;
    _locale = locale;
    _load();
  }

  @override
  void didUpdateWidget(covariant EpisodeEndNextSchedule oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.seriesId != oldWidget.seriesId) {
      _load();
    }
  }

  void _load() {
    _future = _catalog!.getSeries(widget.seriesId, locale: _locale!);
  }

  @override
  Widget build(BuildContext context) {
    return OneOffReadBuilder<SeriesDetail>(
      future: _future,
      builder: (context, read) {
        final scheduledAt = switch (read) {
          OneOffReadLoaded(:final value) => value.nextEpisodeScheduledAt,
          _ => null,
        };
        if (scheduledAt == null) {
          return const SizedBox.shrink();
        }
        final messages = AppMessages.of(context);
        return Padding(
          padding: const EdgeInsets.only(top: 8),
          child: AutospacedText(
            key: const ValueKey('episode-end-next-scheduled'),
            messages.viewerEndNextEpisodeScheduled(
              date: messages.formatDateTimeWithWeekday(scheduledAt),
            ),
            textAlign: TextAlign.center,
            style: Theme.of(
              context,
            ).textTheme.bodyMedium?.copyWith(color: Colors.white),
          ),
        );
      },
    );
  }
}
