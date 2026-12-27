import 'package:flutter/foundation.dart';
import 'package:publira/api/origin.dart';
import 'package:publira/push/firebase_config.dart';

/// Runtime connection settings for the public API.
///
/// Values come from `--dart-define` so a test stack, emulator, or local
/// `pnpm dev:all` can point the same binary at a different host without a rebuild
/// of flavors.
class AppConfig {
  const AppConfig({
    required this.baseUrl,
    required this.tenantHost,
    this.firebase,
    this.googleIosClientId = '',
    this.sessionToken,
    this.release = '',
  });

  factory AppConfig.fromEnvironment() {
    return AppConfig(
      baseUrl: const String.fromEnvironment(
        'PUBLIRA_BASE_URL',
        defaultValue: defaultBaseUrl,
      ),
      tenantHost: const String.fromEnvironment(
        'PUBLIRA_TENANT_HOST',
        defaultValue: defaultTenantHost,
      ),
      firebase: FirebaseConfig.fromEnvironment(),
      googleIosClientId: const String.fromEnvironment(
        'PUBLIRA_GOOGLE_IOS_CLIENT_ID',
      ),
      sessionToken: _givenSessionToken,
      release: const String.fromEnvironment('PUBLIRA_RELEASE'),
    );
  }

  /// `PUBLIRA_SESSION_TOKEN`, which a release build never reads: a store
  /// binary given it would start every install signed in as the one account
  /// the token belongs to. The whole expression is constant, so a release
  /// build does not carry the token at all, not even unused.
  static const String? _givenSessionToken =
      !kReleaseMode && bool.hasEnvironment('PUBLIRA_SESSION_TOKEN')
      ? String.fromEnvironment('PUBLIRA_SESSION_TOKEN')
      : null;

  /// `publira server` itself, which serves the public API under `/rpc` and the
  /// images under `/images`.
  static const defaultBaseUrl = 'http://127.0.0.1:8000';

  /// Dev-seed tenant host (`db/seeds/dev/001_tenant_users.sql`), on the Dev
  /// Container's edge port.
  static const defaultTenantHost = 'localhost:3080';

  /// Android emulator loopback to the host machine.
  static const androidEmulatorBaseUrl = 'http://10.0.2.2:8000';

  /// The origin the public API and the images are served from, whether that
  /// is the tenant's site behind the edge or `publira server` itself.
  final String baseUrl;

  /// The host of the one tenant the app is built for.
  ///
  /// A production build refuses any host but the app manifest's `tenant.host`,
  /// so everything an install keeps on the device is that tenant's, and its
  /// stores save no host beside a value. Only a development build pointed at
  /// another tenant finds what the previous one left. The offline library
  /// alone guards against that, because it would show the other tenant's
  /// series and brand as this one's.
  final String tenantHost;

  /// The Firebase project the push notifications arrive from, or `null` when
  /// this build was given none and push is off.
  final FirebaseConfig? firebase;

  /// The Google iOS client whose URL scheme the build registered from the app
  /// manifest, empty for a build that registered none.
  final String googleIosClientId;

  /// The public-audience JWT the app starts signed in with instead of the
  /// session in the credential store, empty to start signed out without
  /// reading that store, or `null` for a build given neither and for every
  /// release build. `pnpm screenshot:mobile` gives it so every launch starts
  /// as the reader it names.
  final String? sessionToken;

  /// The Publira release the app was built from, which `pnpm build:mobile`
  /// gives from the checkout. Empty for every other build, which no install
  /// then turns away.
  final String release;

  /// Resolves an `image_url` from the API against [baseUrl]. The API
  /// hands out a host-relative path, and keeps the media token it may carry in
  /// the query, so the whole reference has to survive the join.
  ///
  /// An absolute `image_url` is not joined to anything and names its own
  /// host, which is why [imageRequestHeaders] looks at where each page ended
  /// up before it puts the reader on the request.
  Uri imageUri(String imageUrl) => baseUri.resolveUri(Uri.parse(imageUrl));

  /// [baseUrl] parsed: the origin the reader's credential belongs to.
  Uri get baseUri => Uri.parse(baseUrl);

  /// Headers a public image request carries.
  ///
  /// A series eye-catch is served to every reader alike, so only the tenant
  /// travels: the reader's bearer token would unlock nothing and would turn
  /// one shared, cacheable cover into a response held per reader.
  Map<String, String> get publicImageRequestHeaders =>
      imageRequestHeaders('', const []);

  /// Headers the image-server requests for [pages] carry for a reader holding
  /// [accessToken], which is empty for an anonymous one.
  ///
  /// image-server picks the tenant from the request host, which is the ingress
  /// hostname in a deployment but an address or an emulator loopback here, so
  /// the tenant travels in `X-Forwarded-Host` the way the reverse proxy sends
  /// it.
  ///
  /// The bearer token is the reader's session with this server, so it goes
  /// only when every one of [pages] is on [baseUrl]'s origin. A page anywhere
  /// else is asked for the way an anonymous reader would ask for it.
  Map<String, String> imageRequestHeaders(
    String accessToken,
    Iterable<Uri> pages,
  ) {
    final tenant = tenantHost.trim();
    final token = accessToken.trim();
    final base = baseUri;
    final ownOrigin = pages.every((page) => sameOrigin(page, base));
    return {
      if (tenant.isNotEmpty) 'x-forwarded-host': tenant,
      if (token.isNotEmpty && ownOrigin) 'authorization': 'Bearer $token',
    };
  }
}
