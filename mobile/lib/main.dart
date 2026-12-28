import 'package:material_ui/material_ui.dart';
import 'package:publira/app.dart';
import 'package:publira/config.dart';
import 'package:publira/hdr/hdr_images.dart';
import 'package:publira/purchase/store_purchaser.dart';
import 'package:publira/push/firebase_push_messaging.dart';

Future<void> main() async {
  // Initializing Firebase is a platform call, so the binding has to exist
  // first and the first frame waits for it, as it does for whether the screen
  // shows HDR, which decides what images are asked for. A build with no Firebase project,
  // and a device Firebase cannot start on, answer with no messaging service
  // and the app runs with notifications off.
  WidgetsFlutterBinding.ensureInitialized();
  final config = AppConfig.fromEnvironment();
  final (messaging, hdrDisplay) = await (
    FirebasePushMessaging.connect(config.firebase),
    HdrDisplay.connect(),
  ).wait;
  runApp(
    PubliraApp.fromConfig(
      config: config,
      messaging: messaging,
      hdrDisplay: hdrDisplay,
      inAppPurchase: registerDeviceInAppPurchasePlatform(),
    ),
  );
}
