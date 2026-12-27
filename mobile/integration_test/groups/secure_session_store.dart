import 'package:flutter_test/flutter_test.dart';
import 'package:publira/auth/auth_session.dart';
import 'package:publira/auth/session_store.dart';

import '../../test/support/connect_fixture_server.dart';
import '../support/test_app.dart';

/// The session kept in the platform's keychain.
void secureSessionStore() {
  group('secure session store', () {
    const store = SecureSessionStore();

    tearDown(() async {
      await store.clear();
    });

    testApp('a written session survives a new store instance', (tester) async {
      const session = AuthSession(
        accessToken: 'stored-access-token',
        userPublicId: ConnectFixtureServer.memberPublicId,
        userName: ConnectFixtureServer.memberName,
      );

      await store.write(session);
      // A second instance stands in for the next launch: nothing is carried
      // over in memory, so what comes back came from the platform keychain.
      final restored = await const SecureSessionStore().read();

      expect(restored?.accessToken, session.accessToken);
      expect(restored?.userPublicId, session.userPublicId);
      expect(restored?.userName, session.userName);

      await store.clear();
      expect(await const SecureSessionStore().read(), isNull);
    });
  });
}
