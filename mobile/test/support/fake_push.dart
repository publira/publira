import 'dart:async';

import 'package:publira/push/push_device_store.dart';
import 'package:publira/push/push_message.dart';
import 'package:publira/push/push_messaging.dart';
import 'package:publira/push/push_repository.dart';

/// A device whose answers a test writes, so the notification behaviour can be
/// driven without Firebase.
class FakePushMessaging implements PushMessaging {
  FakePushMessaging({
    this.authorization = PushAuthorization.granted,
    this.currentToken = 'device-token',
    this.launchMessage,
    this.initialMessageError,
  });

  PushAuthorization authorization;
  String? currentToken;

  /// The tap that started a terminated app, which [initialMessage] reports
  /// once.
  PushMessage? launchMessage;

  /// Thrown by [initialMessage], standing in for a device that cannot say
  /// which tap launched the app.
  Object? initialMessageError;

  var authorizationRequests = 0;
  var deletedTokens = 0;

  final tokenRefreshController = StreamController<String>.broadcast();
  final foregroundController = StreamController<PushMessage>.broadcast();
  final openedController = StreamController<PushMessage>.broadcast();

  Future<void> close() async {
    await tokenRefreshController.close();
    await foregroundController.close();
    await openedController.close();
  }

  @override
  Future<PushAuthorization> requestAuthorization() async {
    authorizationRequests++;
    return authorization;
  }

  /// Answers [currentToken] and, as both platforms do for every registration,
  /// reports it on [tokenRefreshes] as well.
  @override
  Future<String?> token() async {
    final token = currentToken;
    if (token != null) {
      tokenRefreshController.add(token);
    }
    return token;
  }

  @override
  Stream<String> get tokenRefreshes => tokenRefreshController.stream;

  @override
  Stream<PushMessage> get foregroundMessages => foregroundController.stream;

  @override
  Stream<PushMessage> get openedMessages => openedController.stream;

  @override
  Future<PushMessage?> initialMessage() async {
    final error = initialMessageError;
    if (error != null) {
      throw error;
    }
    final message = launchMessage;
    launchMessage = null;
    return message;
  }

  /// Thrown by [deleteToken], standing in for a device offline at that moment
  /// or a platform that refuses.
  Object? deleteTokenError;

  /// Holds every [deleteToken] call until a test completes it.
  Completer<void>? deleteTokenGate;

  /// What [currentToken] becomes once [deleteToken] has gone through, which
  /// is the ID the next registration is given.
  String? tokenAfterDelete;

  @override
  Future<void> deleteToken() async {
    await deleteTokenGate?.future;
    final error = deleteTokenError;
    if (error != null) {
      throw error;
    }
    deletedTokens++;
    currentToken = tokenAfterDelete;
  }
}

/// The API half, recording what the controller asked it to do.
class FakePushRepository implements PushRepository {
  final registered = <PushToken>[];
  final unregistered = <String>[];

  /// The session each [unregister] call named, `null` for one made with the
  /// session the app holds, in the order of [unregistered].
  final unregisteredWith = <String?>[];
  PushPlatform? lastPlatform;

  /// Thrown by every call of either method until a test clears it, which is
  /// how an unreachable API is acted out. Set it to `null` between calls to
  /// act out one that recovers.
  Object? failure;

  /// Holds every [register] call until a test completes it, which is how a
  /// registration still in flight is acted out.
  Completer<void>? registerGate;

  @override
  Future<void> register({
    required PushToken token,
    required PushPlatform platform,
  }) async {
    await registerGate?.future;
    final error = failure;
    if (error != null) {
      throw error;
    }
    lastPlatform = platform;
    registered.add(token);
  }

  /// Thrown by [unregister] alone, so a test can act out an API that takes
  /// the registration and refuses to take it back.
  Object? unregisterFailure;

  /// Holds every [unregister] call until a test completes it.
  Completer<void>? unregisterGate;

  @override
  Future<void> unregister(String token, {String? accessToken}) async {
    await unregisterGate?.future;
    final error = failure ?? unregisterFailure;
    if (error != null) {
      throw error;
    }
    unregistered.add(token);
    unregisteredWith.add(accessToken);
  }
}

/// A [PushDeviceStore] that keeps the token and its type in memory, so a test
/// does not reach the platform keychain.
class InMemoryPushDeviceStore implements PushDeviceStore {
  InMemoryPushDeviceStore({
    this.token,
    this.stranded = const [],
    this.readError,
    this.writeError,
  });

  PushToken? token;
  List<PushToken> stranded;

  /// Thrown by [read] and [write], standing in for a credential store the
  /// platform refuses.
  Object? readError;
  Object? writeError;

  /// Holds every [write] call until a test completes it.
  Completer<void>? writeGate;

  @override
  Future<PushToken?> read() async {
    final error = readError;
    if (error != null) {
      throw error;
    }
    return token;
  }

  @override
  Future<void> write(PushToken token) async {
    await writeGate?.future;
    final error = writeError;
    if (error != null) {
      throw error;
    }
    this.token = token;
  }

  @override
  Future<void> clear() async {
    token = null;
  }

  @override
  Future<List<PushToken>> readStranded() async => stranded;

  @override
  Future<void> writeStranded(List<PushToken> tokens) async {
    stranded = tokens;
  }
}
