import 'dart:async';

import 'package:clock/clock.dart';
import 'package:publira/models/series_item.dart';

/// The longest a [windowEndTimer] waits in one step.
///
/// On the web build a [Timer] is a `setTimeout`, which browsers fire at once
/// for a delay above 2^31 ms (about 24.8 days), so a window that ends further
/// out than that would fire its timer straight away, and the screen would
/// read again in a loop. A day stays well below that limit and costs one
/// wake-up a day on a screen left open.
const windowEndTimerStep = Duration(hours: 24);

/// When the soonest free window or campaign still open at [now] on one of
/// [episodes] closes, or `null` when no episode has one. A window the
/// free-after-publication rule opened never closes on its own, so it is no
/// candidate.
DateTime? soonestWindowEnd(Iterable<EpisodeItem> episodes, DateTime now) {
  DateTime? soonest;
  for (final episode in episodes) {
    for (final end in [
      if (!episode.freeWindowIsOpenEnded) episode.freeUntil,
      episode.campaign?.endsAt,
    ]) {
      if (end != null &&
          end.isAfter(now) &&
          (soonest == null || end.isBefore(soonest))) {
        soonest = end;
      }
    }
  }
  return soonest;
}

/// Arms a timer that calls [onEnd] once [end] has passed, or [onStep] after
/// [windowEndTimerStep] when [end] is further off than that.
///
/// [onStep] arms the next step, as a rule by asking again which end is the
/// soonest; nothing a screen shows has changed by then, so it reads nothing.
/// A step that fires after [end] calls [onEnd] instead: a device asleep, or a
/// browser tab in the background, holds a timer past its delay, and a screen
/// asking again which end is the soonest would pass over one already gone.
Timer windowEndTimer({
  required DateTime end,
  required void Function() onEnd,
  required void Function() onStep,
}) {
  final remaining = end.difference(clock.now());
  if (remaining <= windowEndTimerStep) {
    return Timer(remaining, onEnd);
  }
  return Timer(windowEndTimerStep, () {
    if (clock.now().isBefore(end)) {
      onStep();
    } else {
      onEnd();
    }
  });
}
