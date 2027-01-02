import 'package:material_ui/material_ui.dart';
import 'package:publira/catalog/one_off_read.dart';
import 'package:publira/l10n/formatting.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/models/episode_detail.dart';
import 'package:publira/purchase/purchase_repository.dart';
import 'package:publira/typography/autospaced_text.dart';

/// What opened the episode that just ended to this reader, and until when.
///
/// A purchase, the reader's own credit, and a plan open the body alike, so the
/// reader is told which this is. A purchase and a ticket say until when they
/// open it: the reader's own end, which the terms the episode is sold on today
/// do not tell. One whose end [detail] does not name says nothing of an end,
/// since a server that does not say and a copy read off the device leave it
/// unnamed as well as a grant with no end.
///
/// It holds the space below it, so an episode nothing is said of leaves no gap.
class EpisodeEndAccess extends StatefulWidget {
  const EpisodeEndAccess({super.key, required this.detail});

  final EpisodeDetail detail;

  @override
  State<EpisodeEndAccess> createState() => _EpisodeEndAccessState();
}

class _EpisodeEndAccessState extends State<EpisodeEndAccess> {
  PurchaseRepository? _purchases;

  /// What the reader holds of the series, asked for only where a purchase
  /// opened the episode.
  ///
  /// The episode's own read answers a rental as a purchase too, and neither
  /// its end nor the terms the episode is sold on tell the two apart, since a
  /// plan held beside a rental leaves no end and the tenant may have stopped
  /// renting the episode out. Only owning it is called purchased, and a read
  /// that fails leaves it unsaid.
  Future<SeriesPurchaseState>? _holdings;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final purchases = PurchaseScope.maybeOf(context)?.repository;
    if (identical(purchases, _purchases)) {
      return;
    }
    _purchases = purchases;
    _load();
  }

  @override
  void didUpdateWidget(covariant EpisodeEndAccess oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (!identical(widget.detail, oldWidget.detail)) {
      _load();
    }
  }

  void _load() {
    final detail = widget.detail;
    // A copy read off the device names no series to ask about.
    _holdings =
        detail.entitlementSource == EpisodeEntitlementSource.purchase &&
            detail.seriesInternalId.isNotEmpty
        ? _purchases?.seriesEpisodeAccess(detail.seriesInternalId)
        : null;
  }

  @override
  Widget build(BuildContext context) {
    return OneOffReadBuilder<SeriesPurchaseState>(
      future: _holdings,
      builder: (context, read) => _lines(
        context,
        owned: switch (read) {
          OneOffReadLoaded(:final value) => value.ownedEpisodeIds.contains(
            widget.detail.episode.internalId,
          ),
          _ => false,
        },
      ),
    );
  }

  Widget _lines(BuildContext context, {required bool owned}) {
    final messages = AppMessages.of(context);
    final source = widget.detail.entitlementSource;
    final endsAt = widget.detail.entitlementEndsAt;
    final until = endsAt == null
        ? null
        : (
            'episode-end-access-until',
            messages.viewerAccessUntil(
              date: messages.formatDateTimeWithWeekday(endsAt),
            ),
          );
    final lines = switch (source) {
      EpisodeEntitlementSource.creator => [
        ('episode-end-creator-access', messages.viewerCreatorAccess),
      ],
      EpisodeEntitlementSource.subscription => [
        ('episode-end-plan-access', messages.purchaseIncludedInPlan),
      ],
      EpisodeEntitlementSource.purchase => [
        if (owned) ('episode-end-owned', messages.purchaseOwned),
        ?until,
      ],
      EpisodeEntitlementSource.accessTicket => [?until],
      EpisodeEntitlementSource.unspecified => const <(String, String)>[],
    };
    if (lines.isEmpty) {
      return const SizedBox.shrink();
    }
    final style = Theme.of(
      context,
    ).textTheme.bodyMedium?.copyWith(color: Colors.white70);
    return Padding(
      padding: const EdgeInsets.only(bottom: 24),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (final (key, text) in lines)
            AutospacedText(
              key: ValueKey(key),
              text,
              textAlign: TextAlign.center,
              style: style,
            ),
        ],
      ),
    );
  }
}
