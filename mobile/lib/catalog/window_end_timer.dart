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
Timer windowEndTimer({
  required DateTime end,
  required DateTime now,
  required void Function() onEnd,
  required void Function() onStep,
}) {
  final remaining = end.difference(now);
  return remaining > windowEndTimerStep
      ? Timer(windowEndTimerStep, onStep)
      : Timer(remaining, onEnd);
}
