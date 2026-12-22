import 'dart:async';

/// The longest a [windowEndTimer] waits in one step.
///
/// On the web build a [Timer] is a `setTimeout`, which browsers fire at once
/// for a delay above 2^31 ms (about 24.8 days), so a window that ends further
/// out than that would fire its timer straight away, and the screen would
/// read again in a loop. A day stays well below that limit and costs one
/// wake-up a day on a screen left open.
const windowEndTimerStep = Duration(hours: 24);

/// Arms a timer that calls [onEnd] once [end] has passed, or [onStep] after
/// [windowEndTimerStep] when [end] is further off than that.
///
/// [onStep] arms the next step, as a rule by asking again which end is the
/// soonest; nothing a screen shows has changed by then, so it reads nothing.
/// A step that fires after [end] calls [onEnd] instead: a device asleep, or a
/// browser tab in the background, holds a timer past its delay, and a screen
/// asking again which end is the soonest would pass over one already gone.
///
/// [clock] answers the current time, the device's unless a test stands its
/// own in for it.
Timer windowEndTimer({
  required DateTime end,
  required void Function() onEnd,
  required void Function() onStep,
  DateTime Function() clock = DateTime.now,
}) {
  final remaining = end.difference(clock());
  if (remaining <= windowEndTimerStep) {
    return Timer(remaining, onEnd);
  }
  return Timer(windowEndTimerStep, () {
    if (clock().isBefore(end)) {
      onStep();
    } else {
      onEnd();
    }
  });
}
