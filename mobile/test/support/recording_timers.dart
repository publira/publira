import 'dart:async';

/// Runs [body] in a zone that adds the delay of every timer armed in it to
/// [delays], timers armed by the frames [body] pumps included, for a test of
/// what a screen schedules: no widget shows a timer that has not fired yet.
Future<void> recordingTimers(
  List<Duration> delays,
  Future<void> Function() body,
) => runZoned(
  body,
  zoneSpecification: ZoneSpecification(
    createTimer: (self, parent, zone, duration, callback) {
      delays.add(duration);
      return parent.createTimer(zone, duration, callback);
    },
  ),
);
