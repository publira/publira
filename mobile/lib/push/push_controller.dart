import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:publira/auth/auth_session.dart';
import 'package:publira/push/push_device_store.dart';
import 'package:publira/push/push_message.dart';
import 'package:publira/push/push_messaging.dart';
import 'package:publira/push/push_repository.dart';

/// Why the last attempt to turn notifications on did not settle on.
enum PushFailure {
  /// The reader turned the OS prompt down, or notifications are off for the
  /// app in system settings. The switch settles back to off with a line
  /// pointing at system settings, and the app does not ask again on its own.
  denied,

  /// The device could not register with FCM, or the API could not be reached. The
  /// switch goes back to off and the reader can try again.
  unavailable,
}

/// Owns the new-episode notifications the reader can turn on, and everything
/// that follows from one: the registration on the server, the messages
/// that arrive while the app is in front, and the tap that opens an episode.
///
/// A member is told on the device when the tenant publishes a new episode, and
/// a tap opens that episode's viewer with the series behind it. The account
/// screen carries the switch for these notifications.
///
/// A build with no Firebase project has [supported] false and nothing here
/// runs, so the account screen leaves the switch out entirely.
class PushController extends ChangeNotifier {
  PushController({
    required this._messaging,
    required this._repository,
    required this._store,
    PushPlatform? platform,
  }) : _platform = platform ?? PushPlatform.current();

  final PushMessaging? _messaging;
  final PushRepository _repository;
  final PushDeviceStore _store;
  final PushPlatform? _platform;

  final _subscriptions = <StreamSubscription<Object?>>[];

  /// Completed by [start] once the token this install stored has been read.
  ///
  /// The session is restored at launch beside [start], not after it, so the
  /// sign-in it reports can arrive while the read is still in flight. A
  /// sign-in, a sign-out, and the switch wait for this first: one that went
  /// ahead would find no token, and the sign-in that re-registers the device
  /// is reported only once.
  final _storedTokenRead = Completer<void>();

  PushToken? _token;
  String? _adopting;
  Future<void>? _adoption;

  /// Registrations this install stopped claiming while the API could not be
  /// told, which the server may still hold under a reader who has left. The
  /// next sign-in takes them back.
  var _stranded = const <PushToken>[];
  Future<void>? _settling;

  /// The [handleSessionEnd] under way, which the next sign-in waits for: the
  /// session is dropped without waiting for it, and a reader quick to sign in
  /// would otherwise have the device registered under them with the token
  /// that is about to be stopped.
  Future<void>? _ending;

  /// Advanced whenever this install stops claiming a registration or a
  /// session ends, so an adoption or an enable still in flight can tell that
  /// the reader turned notifications off or signed out under it and leave
  /// their choice standing.
  var _generation = 0;

  /// Whether [_enable] is between reading [_generation] and settling on a
  /// registration, which is when a session end has to be remembered for it.
  var _enabling = false;

  /// The first session that ended while [_enable] was in flight: the one its
  /// registration was made under, and so the one it is taken back with.
  ({AuthSession session, bool accountDeleted})? _endedWhileEnabling;
  var _updating = false;
  PushFailure? _failure;
  PushMessage? _foregroundMessage;
  String? _pendingRoute;

  /// Whether this build can deliver notifications at all. False leaves the
  /// account screen without a switch rather than with one that cannot work.
  bool get supported => _messaging != null && _platform != null;

  /// Whether this device is registered for new-episode notifications.
  bool get enabled => _token != null;

  /// Whether a registration is in flight, which is what holds the switch.
  bool get updating => _updating;

  /// Why turning notifications on did not work, or `null` when nothing has
  /// gone wrong. It stays until the reader tries the switch again, which is
  /// what clears it.
  PushFailure? get failure => _failure;

  /// A message that arrived while the app was in front, which FCM does not
  /// draw. Read it with [acknowledgeForegroundMessage], which clears it.
  PushMessage? get foregroundMessage => _foregroundMessage;

  /// Where a tapped notification asks the app to go, or `null` when there is
  /// nothing waiting. Read it with [acknowledgePendingRoute], which clears it.
  ///
  /// An empty one is a tap on a payload naming no route the app can open,
  /// which sends the reader to the catalog.
  String? get pendingRoute => _pendingRoute;

  /// Subscribes to the device's messages and restores what this install had
  /// registered before, so a relaunch keeps the switch where the reader left
  /// it.
  ///
  /// Nothing here asks for permission: the OS prompt belongs to the first time
  /// the reader turns the switch on. A device that cannot say which tap
  /// launched the app costs the reader that tap, not the launch.
  Future<void> start() async {
    final messaging = _messaging;
    try {
      if (messaging == null || _platform == null) {
        return;
      }
      _subscriptions.add(messaging.tokenRefreshes.listen(_onTokenRefreshed));
      _subscriptions.add(
        messaging.foregroundMessages.listen((message) {
          if (!message.hasCopy) {
            return;
          }
          _foregroundMessage = message;
          notifyListeners();
        }),
      );
      _subscriptions.add(messaging.openedMessages.listen(_onMessageOpened));
      await _readStoredToken();
    } finally {
      if (!_storedTokenRead.isCompleted) {
        _storedTokenRead.complete();
      }
    }

    // The tap that launched a terminated app is reported once, and only to
    // whoever asks for it, so it is read after the streams are in place.
    final PushMessage? initial;
    try {
      initial = await messaging.initialMessage();
    } on Object {
      // The launching tap is lost, and the app opens where it would have
      // without one.
      return;
    }
    if (initial != null) {
      _onMessageOpened(initial);
    }
  }

  Future<void> _readStoredToken() async {
    try {
      _stranded = await _store.readStranded();
    } on Object {
      // Nothing to take back that this launch can name, so whatever was left
      // behind stays with the reader it was registered under.
    }
    PushToken? stored;
    try {
      stored = await _store.read();
    } on Object {
      // A credential store this launch cannot read leaves the switch off,
      // which the reader can turn back on. Failing the launch over it would
      // cost them the app rather than the notifications.
      stored = null;
    }
    if (stored != null) {
      _token = stored;
      notifyListeners();
    }
  }

  /// Turns notifications on or off for the signed-in reader.
  ///
  /// Turning them on asks the OS the first time, so a reader who denies it
  /// sees the switch settle back to off with [failure] set to
  /// [PushFailure.denied]. Turning them off unregisters the device and stops
  /// this install's token, so a message already on its way finds nothing to
  /// deliver to.
  Future<void> setEnabled(bool value) async {
    final messaging = _messaging;
    final platform = _platform;
    if (messaging == null || platform == null || _updating) {
      return;
    }
    _updating = true;
    _failure = null;
    notifyListeners();
    try {
      await _storedTokenRead.future;
      if (value) {
        await _enable(messaging, platform);
      } else {
        await _disable(messaging);
      }
    } finally {
      _updating = false;
      notifyListeners();
    }
  }

  /// Re-registers the device under the reader who just signed in, so a device
  /// that was left on keeps notifying — for them, and no longer for whoever
  /// held the session before.
  ///
  /// The device is asked which installation ID it is registered under now,
  /// and that one is registered rather than the one this install stored. A
  /// release before the move to installation IDs stored an FCM registration
  /// token, which the device no longer reports, and an installation ID can
  /// itself be replaced while the app is not running. A device that cannot
  /// answer registers the stored one again as the kind of value it was stored
  /// as, so a registration token keeps going out through the target FCM
  /// delivers it on. This runs once
  /// the session is back, which registering needs; a failure is retried the
  /// next time the app is signed in, and the reader is not told: they did not
  /// ask for anything just now.
  ///
  /// A registration an earlier session ended without taking back is taken
  /// back first, so the reader before stops being notified on this device.
  Future<void> handleSignedIn() async {
    await _storedTokenRead.future;
    final messaging = _messaging;
    if (messaging == null || _platform == null) {
      return;
    }
    await _ending;
    await _settleStranded();
    final stored = _token;
    if (stored == null) {
      return;
    }
    final generation = _generation;
    final current = await messaging.token();
    // An adoption the device's report started may have gone out before the
    // session was back, so it is waited for and registered again either way.
    await _adoption;
    final held = _token;
    if (generation != _generation || held == null) {
      return;
    }
    await _adoptToken(
      current == null || current.isEmpty
          ? held
          : PushToken.installationId(current),
    );
  }

  /// Takes the device off the delivery list with [session], the one about
  /// to be dropped, however it ends: the reader's own sign-out, a token the
  /// API refused, an expiry, or a password reset.
  ///
  /// `AuthController` starts this as it lets the session go, and the
  /// unregister carries [session]'s token, which the API may still accept.
  /// One it refuses, or an API out of reach, leaves the registration
  /// remembered for the next sign-in on the device to take back, since
  /// stopping the token below can fail as well and then nothing else would.
  /// An account the API has just deleted took its registrations with it, so
  /// [accountDeleted] skips the call. The token is stopped either way.
  Future<void> handleSessionEnd(
    AuthSession session, {
    required bool accountDeleted,
  }) {
    final previous = _ending;
    final ending = _ending = _endSession(
      session,
      accountDeleted: accountDeleted,
      after: previous,
    );
    return ending.whenComplete(() {
      if (_ending == ending) {
        _ending = null;
      }
    });
  }

  Future<void> _endSession(
    AuthSession session, {
    required bool accountDeleted,
    Future<void>? after,
  }) async {
    await after;
    await _storedTokenRead.future;
    // Advanced even with nothing on yet: an enable still registering is
    // under this session, and the registration it lands has to be taken back
    // rather than claimed for whoever comes next.
    _generation++;
    if (_enabling) {
      _endedWhileEnabling ??= (
        session: session,
        accountDeleted: accountDeleted,
      );
    }
    final token = _token;
    if (token == null) {
      return;
    }
    if (accountDeleted) {
      await _stopToken();
    } else {
      final unregistered = await _unregister(
        token,
        accessToken: session.accessToken,
      );
      await _stopAfterUnregister(token, unregistered: unregistered);
    }
    // The session was dropped without waiting for this, so the switch a
    // reader quick to sign in again is shown has to hear that it went off.
    notifyListeners();
  }

  /// Reads and clears [foregroundMessage].
  PushMessage? acknowledgeForegroundMessage() {
    final message = _foregroundMessage;
    _foregroundMessage = null;
    return message;
  }

  /// Reads and clears [pendingRoute].
  String? acknowledgePendingRoute() {
    final route = _pendingRoute;
    _pendingRoute = null;
    return route;
  }

  @override
  void dispose() {
    for (final subscription in _subscriptions) {
      unawaited(subscription.cancel());
    }
    _subscriptions.clear();
    super.dispose();
  }

  Future<void> _enable(PushMessaging messaging, PushPlatform platform) async {
    // A session end still stopping the token, or a registration being taken
    // back, may concern the value this install is addressed by, and neither
    // may land after this register: the switch would be on over a device
    // that no longer delivers.
    await _ending;
    await _settling;
    final generation = _generation;
    _enabling = true;
    try {
      await _register(messaging, platform, generation);
    } finally {
      _enabling = false;
      _endedWhileEnabling = null;
    }
  }

  Future<void> _register(
    PushMessaging messaging,
    PushPlatform platform,
    int generation,
  ) async {
    if (await messaging.requestAuthorization() == PushAuthorization.denied) {
      _failure = PushFailure.denied;
      return;
    }
    final installationId = await messaging.token();
    if (installationId == null || installationId.isEmpty) {
      _failure = PushFailure.unavailable;
      return;
    }
    final token = PushToken.installationId(installationId);
    try {
      await _repository.register(token: token, platform: platform);
    } on Object {
      _failure = PushFailure.unavailable;
      return;
    }
    // Registering moved it to this reader, so nobody else is left holding it.
    await _forgetStranded(token);
    if (generation != _generation) {
      await _withdrawEnabled(token, messaging);
      return;
    }
    try {
      await _store.write(token);
    } on Object {
      // The registration is on the server and this device cannot remember it,
      // so the switch would come back off on the next launch while the server
      // kept sending. Take the registration back and report the failure, which
      // leaves both sides saying the same thing.
      final unregistered = await _unregister(token);
      await _stopAfterUnregister(
        token,
        unregistered: unregistered,
        messaging: messaging,
      );
      _failure = PushFailure.unavailable;
      return;
    }
    if (generation != _generation) {
      await _withdrawEnabled(token, messaging);
      return;
    }
    _token = token;
  }

  /// Takes back a registration that landed after the session it was made
  /// under ended, the way that session's end would have had the switch been
  /// on: unregistered with the ending session, and the token stopped.
  ///
  /// The session end found nothing on and left it alone, so without this the
  /// server would keep notifying the reader who signed out, and the token
  /// written down would bring the switch back on at the next launch. Nothing
  /// is reported: the reader left rather than had the switch fail.
  Future<void> _withdrawEnabled(
    PushToken token,
    PushMessaging messaging,
  ) async {
    final ended = _endedWhileEnabling;
    if (ended != null && ended.accountDeleted) {
      await _stopToken(messaging: messaging);
      return;
    }
    final unregistered = await _unregister(
      token,
      accessToken: ended?.session.accessToken,
    );
    await _stopAfterUnregister(
      token,
      unregistered: unregistered,
      messaging: messaging,
    );
  }

  Future<void> _disable(PushMessaging messaging) async {
    _generation++;
    final token = _token;
    if (token == null) {
      await _stopToken(messaging: messaging);
      return;
    }
    final unregistered = await _unregister(token);
    await _stopAfterUnregister(
      token,
      unregistered: unregistered,
      messaging: messaging,
    );
  }

  /// Unregisters [token] and answers whether the API took it off.
  /// [accessToken] is the session to call with when it is not the one the app
  /// holds.
  Future<bool> _unregister(PushToken token, {String? accessToken}) async {
    try {
      await _repository.unregister(token.value, accessToken: accessToken);
    } on Object {
      return false;
    }
    await _forgetStranded(token);
    return true;
  }

  /// Stops [token] once its unregister has been tried, and remembers it for
  /// the next sign-in to take back when neither settled it.
  ///
  /// Stopping an installation ID is what makes a row the API never heard of
  /// die at its next send, so only one the device could not stop is left
  /// behind. A registration token an earlier release obtained is not what the
  /// device stops, so one the API did not take off is left behind either way.
  /// Taking one back moves it to the reader who signs in next, which counts
  /// against the devices the server holds for them, so nothing is remembered
  /// that does not need it.
  Future<void> _stopAfterUnregister(
    PushToken token, {
    required bool unregistered,
    PushMessaging? messaging,
  }) async {
    final stopped = await _stopToken(messaging: messaging);
    if (unregistered ||
        (stopped && token.type == PushTokenType.installationId)) {
      return;
    }
    await _strand(token);
  }

  Future<void> _strand(PushToken token) async {
    if (_stranded.any((stranded) => stranded.value == token.value)) {
      return;
    }
    _stranded = [..._stranded, token];
    await _saveStranded();
  }

  /// Takes back, under the reader who has just signed in, every registration
  /// a session ended without taking back.
  ///
  /// The server unregisters a value only for the reader who holds it, and the
  /// one who left it is gone, so each is first registered under the reader in
  /// hand, which moves it to them, and then unregistered. One the device is
  /// registered under again is the reader's own now and is only forgotten:
  /// the sign-in moves it to them along with the switch. One that cannot be
  /// taken back yet is kept for the next sign-in.
  Future<void> _settleStranded() {
    return _settling ??= _settle().whenComplete(() => _settling = null);
  }

  Future<void> _settle() async {
    final platform = _platform;
    if (platform == null) {
      return;
    }
    for (final token in _stranded) {
      if (token.value != _token?.value) {
        try {
          await _repository.register(token: token, platform: platform);
          await _repository.unregister(token.value);
        } on Object {
          continue;
        }
      }
      await _forgetStranded(token);
    }
  }

  Future<void> _forgetStranded(PushToken token) async {
    if (!_stranded.any((stranded) => stranded.value == token.value)) {
      return;
    }
    _stranded = [
      for (final stranded in _stranded)
        if (stranded.value != token.value) stranded,
    ];
    await _saveStranded();
  }

  Future<void> _saveStranded() async {
    try {
      await _store.writeStranded(_stranded);
    } on Object {
      // Kept for this run alone; a relaunch forgets what this one could not
      // write down.
    }
  }

  /// Forgets the token this device holds, on both sides of the platform.
  ///
  /// Nothing here throws. It runs on the way out of a session and out of a
  /// failed enable, neither of which has anywhere to report a credential store
  /// that refused: what matters is that the controller stops claiming a
  /// registration, and that the token itself is stopped so a row the server
  /// still holds is dropped at its next send.
  ///
  /// Answers whether the device stopped the token on the platform's side.
  Future<bool> _stopToken({PushMessaging? messaging}) async {
    _generation++;
    try {
      await _store.clear();
    } on Object {
      // The stored value outlives this run. It names a token that is about to
      // be invalidated, so the next launch reads a registration the server
      // will drop at its first send.
    }
    _token = null;
    final device = messaging ?? _messaging;
    if (device == null) {
      return false;
    }
    try {
      await device.deleteToken();
    } on Object {
      // Deleting the token is what makes an unregister the API never heard
      // about settle itself; a device that cannot do it is left to the
      // unregister that did go through, or to the next sign-in.
      return false;
    }
    return true;
  }

  void _onTokenRefreshed(String installationId) {
    if (_token == null ||
        installationId.isEmpty ||
        installationId == _token?.value ||
        installationId == _adopting) {
      return;
    }
    final adoption = _adoption = _adoptToken(
      PushToken.installationId(installationId),
    );
    unawaited(adoption);
  }

  /// Registers [token] on the server in place of the one this install holds,
  /// or again when it is the same one, and takes the replaced one off.
  Future<void> _adoptToken(PushToken token) async {
    final platform = _platform;
    final previous = _token;
    if (platform == null || previous == null) {
      return;
    }
    final generation = _generation;
    _adopting = token.value;
    try {
      try {
        await _repository.register(token: token, platform: platform);
      } on Object {
        // The old token is kept, so the next refresh or the next sign-in
        // registers again rather than leaving the device on nothing.
        return;
      }
      if (generation != _generation) {
        await _withdraw(token);
        return;
      }
      if (token != previous) {
        try {
          await _store.write(token);
        } on Object {
          // The new token is registered and this device cannot write it down.
          // It is still the one FCM will deliver to, so it is adopted in
          // memory; a relaunch reads the old value, and the sign-in that
          // follows moves the row back to this one.
        }
        if (generation != _generation) {
          await _withdraw(token);
          return;
        }
      }
      _token = token;
      notifyListeners();
      if (token.value != previous.value) {
        try {
          await _repository.unregister(previous.value);
        } on Object {
          // A token FCM replaced is dropped at its next send. A registration
          // token left from before the move to installation IDs may still be
          // deliverable, so a row this call could not remove can notify the
          // device a second time.
        }
      }
    } finally {
      if (_adopting == token.value) {
        _adopting = null;
      }
    }
  }

  /// Takes back a registration that landed after the reader turned
  /// notifications off or the session ended, whose own unregister may have
  /// reached the server first.
  ///
  /// The token it names may have been registered after the device stopped
  /// the one before it, so one the API does not take off is left behind for
  /// the next sign-in.
  Future<void> _withdraw(PushToken token) async {
    if (!await _unregister(token)) {
      await _strand(token);
    }
  }

  void _onMessageOpened(PushMessage message) {
    // An empty route is a payload naming none the app can open, which is still
    // a tap: the reader is sent to the catalog rather than left where they
    // were.
    _pendingRoute = message.route;
    notifyListeners();
  }
}
