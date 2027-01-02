import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';

import '../test/support/window_focus_precondition.dart';
import 'groups/fixture_public_api.dart';
import 'groups/hdr_reading.dart';
import 'groups/live_public_api.dart';
import 'groups/offline_reading.dart';
import 'groups/page_decryption.dart';
import 'groups/secure_session_store.dart';
import 'groups/shuffled_pages.dart';

/// Every on-device test, a file per group under `groups/`.
///
/// `flutter test integration_test` builds and installs the app once for each
/// file named `*_test.dart`, so this is the only one.
void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  // A tap whose offset does not land on the widget it was given is delivered
  // to whatever is drawn there, and every wait after it then times out on a
  // finder that has nothing to do with the miss. Failing at the tap is what
  // names the row that was not on screen.
  WidgetController.hitTestWarningShouldBeFatal = true;

  setUpAll(expectWindowFocus);

  fixturePublicApi();
  livePublicApi();
  secureSessionStore();
  offlineReading();
  pageDecryption();
  hdrReading();
  shuffledPages();
}
