import 'package:clock/clock.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/auth/auth_scope.dart';
import 'package:publira/catalog/free_until_badge.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/models/episode_detail.dart';
import 'package:publira/navigation/app_tabs.dart';
import 'package:publira/router.dart';
import 'package:publira/screens/episode_viewer/episode_gate.dart';
import 'package:publira/typography/autospaced_text.dart';

/// What stands where the pages would be when the tenant makes a reader prove
/// an age for this series and they have not: the blurred opening pages, with
/// the age gate over them.
///
/// Its three states are the three things that can be missing: the session,
/// the birth date, or the years themselves. Unlike a locked episode it offers
/// no free one to read instead: the rule covers the whole series, so every
/// episode of it is closed the same way.
class EpisodeAgeGate extends StatelessWidget {
  const EpisodeAgeGate({
    super.key,
    required this.seriesId,
    required this.detail,
    required this.readerHasBirthDate,
    required this.onAddBirthDate,
  });

  final String seriesId;
  final EpisodeDetail detail;

  /// Whether the reader has a birth date on their account.
  final bool readerHasBirthDate;

  /// Takes the reader to where they give their birth date.
  final VoidCallback onAddBirthDate;

  @override
  Widget build(BuildContext context) {
    final messages = AppMessages.of(context);
    final String message;
    final Widget? ageAction;
    if (!AuthScope.of(context).isSignedIn) {
      message = messages.viewerAgeRestrictedGuest;
      ageAction = FilledButton(
        onPressed: () => context.pushInTab(AppRoutes.signIn),
        child: AutospacedText(messages.commonSignIn),
      );
    } else if (readerHasBirthDate) {
      message = messages.viewerAgeRestrictedTooYoung;
      ageAction = null;
    } else {
      message = messages.viewerAgeRestrictedNoBirthDate;
      ageAction = FilledButton(
        onPressed: onAddBirthDate,
        child: AutospacedText(messages.viewerAgeRestrictedAddBirthDate),
      );
    }
    // A reader who can still prove their age is told the episode is free
    // for now, since proving it in time is what reads it for nothing. One the
    // rule stops for good is not offered what they cannot take.
    final freeUntil = detail.episode.isFreeAt(clock.now())
        ? detail.episode.freeUntil
        : null;
    return EpisodeGate(
      key: const ValueKey('episode-age-restricted'),
      detail: detail,
      badge: freeUntil == null || readerHasBirthDate
          ? null
          : FreeUntilBadge(
              key: const ValueKey('episode-free-until'),
              freeUntil: freeUntil,
            ),
      title: messages.viewerAgeRestrictedTitle,
      message: message,
      actions: [
        ?ageAction,
        GateSeriesButton(seriesId: seriesId),
      ],
    );
  }
}
