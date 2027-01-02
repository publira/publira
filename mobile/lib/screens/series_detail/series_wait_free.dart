import 'dart:async';

import 'package:clock/clock.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/catalog/window_end_timer.dart';
import 'package:publira/l10n/formatting.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/models/series_item.dart';
import 'package:publira/typography/autospaced_text.dart';
import 'package:publira/wait_free/wait_free_repository.dart';

/// The series' wait-for-free rule, which every reader is shown, and under it
/// where the signed-in reader's own ticket stands.
class SeriesWaitFree extends StatefulWidget {
  const SeriesWaitFree({
    super.key,
    required this.rule,
    required this.marksEpisodes,
    required this.ticket,
    required this.ticketFailed,
  });

  final WaitFreeRule rule;

  /// Whether the list below marks an episode the rule keeps a ticket off.
  final bool marksEpisodes;

  /// Where the reader stands, or `null` for a guest and while it is unknown.
  final WaitFreeTicketState? ticket;

  /// Whether the read of [ticket] failed.
  final bool ticketFailed;

  @override
  State<SeriesWaitFree> createState() => _SeriesWaitFreeState();
}

class _SeriesWaitFreeState extends State<SeriesWaitFree> {
  /// Fires once the reader's next ticket is ready, which is when a screen left
  /// open says so.
  Timer? _ready;

  @override
  void initState() {
    super.initState();
    _scheduleReady();
  }

  @override
  void didUpdateWidget(SeriesWaitFree oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(oldWidget.ticket, widget.ticket)) {
      _scheduleReady();
    }
  }

  @override
  void dispose() {
    _ready?.cancel();
    super.dispose();
  }

  void _scheduleReady() {
    _ready?.cancel();
    final nextAvailableAt = widget.ticket?.nextAvailableAt;
    _ready = nextAvailableAt == null || !nextAvailableAt.isAfter(clock.now())
        ? null
        : windowEndTimer(
            end: nextAvailableAt,
            onStep: _scheduleReady,
            onEnd: () => setState(() {}),
          );
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final messages = AppMessages.of(context);
    final quiet = theme.textTheme.bodyMedium?.copyWith(
      color: theme.colorScheme.onSurfaceVariant,
    );
    final ticket = widget.ticket;
    final nextAvailableAt = ticket?.nextAvailableAt;
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        spacing: 4,
        children: [
          AutospacedText(
            key: const ValueKey('series-wait-free-rule'),
            messages.seriesWaitFreeRule(
              accessHours: widget.rule.accessHours,
              rechargeHours: widget.rule.rechargeHours,
            ),
            style: quiet,
          ),
          if (widget.marksEpisodes)
            AutospacedText(
              key: const ValueKey('series-wait-free-excluded-note'),
              messages.seriesWaitFreeExcludedNote,
              style: quiet,
            ),
          if (widget.ticketFailed)
            AutospacedText(
              key: const ValueKey('series-wait-free-failed'),
              messages.viewerWaitFreeStateFailed,
              style: quiet,
            )
          else if (ticket != null)
            nextAvailableAt == null || ticket.isReadyAt(clock.now())
                ? AutospacedText(
                    key: const ValueKey('series-wait-free-ready'),
                    messages.seriesWaitFreeReady,
                    style: theme.textTheme.titleSmall?.copyWith(
                      color: theme.colorScheme.primary,
                    ),
                  )
                : AutospacedText(
                    key: const ValueKey('series-wait-free-next'),
                    messages.seriesWaitFreeNextReadyAt(
                      date: messages.formatDateTimeWithWeekday(nextAvailableAt),
                    ),
                    style: theme.textTheme.titleSmall,
                  ),
        ],
      ),
    );
  }
}

/// The mark on the row of an episode the rule keeps a ticket off.
class WaitFreeExcludedBadge extends StatelessWidget {
  const WaitFreeExcludedBadge({super.key});

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return DecoratedBox(
      decoration: BoxDecoration(
        color: theme.colorScheme.surfaceContainerHighest,
        borderRadius: BorderRadius.circular(6),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
        child: AutospacedText(
          AppMessages.of(context).seriesWaitFreeExcluded,
          style: theme.textTheme.labelSmall?.copyWith(
            color: theme.colorScheme.onSurfaceVariant,
          ),
        ),
      ),
    );
  }
}
