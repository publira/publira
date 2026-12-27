import 'package:material_ui/material_ui.dart';
import 'package:publira/catalog/creator_credits.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/typography/autospaced_text.dart';

/// The shell every state of the viewer shares: dark, so a page carries the
/// screen, and the same throughout, so the transition from one state to the
/// next does not flash.
class EpisodeViewerScaffold extends StatelessWidget {
  const EpisodeViewerScaffold({
    super.key,
    required this.title,
    required this.body,
    this.titleLocale,
    this.credits = const [],
    this.share,
  });

  final String title;

  /// The language [title] was served in, or `null` for the app's own.
  final Locale? titleLocale;

  /// The episode's own credits, never the series': an artist who took over
  /// part way through is on the episodes they drew.
  final List<SeriesCreator> credits;

  final Widget? share;
  final Widget body;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(
        title: credits.isEmpty
            ? AutospacedText(title, locale: titleLocale)
            : Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: [
                  AutospacedText(
                    title,
                    locale: titleLocale,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                  CreatorCredits(
                    key: const ValueKey('episode-credits'),
                    credits: credits,
                    style: Theme.of(context).textTheme.bodySmall,
                    roleColor: Colors.white70,
                    nameColor: Colors.white,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                ],
              ),
        backgroundColor: Colors.black,
        foregroundColor: Colors.white,
        actions: [?share],
      ),
      body: body,
    );
  }
}
