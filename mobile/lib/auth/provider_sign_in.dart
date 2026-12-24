import 'package:flutter/widgets.dart';
import 'package:publira/auth/identity_provider.dart';

/// What a provider's own sign-in hands back, ready for
/// `AuthService/LoginWithIdToken` or the confirmation `RequestEmailChange` and
/// `DeleteMe` take of an account without a password (`provider`, `id_token`,
/// and `nonce` on `RequestEmailChangeRequest` and `DeleteMeRequest`).
@immutable
class ProviderCredential {
  const ProviderCredential({
    required this.provider,
    required this.idToken,
    required this.nonce,
    this.authorizationCode = '',
    this.redirectUri = '',
    this.name = '',
  });

  final IdentityProvider provider;
  final String idToken;

  /// The nonce as generated. The token carries it as it is (Google and
  /// Microsoft) or as its SHA-256 in hex (Apple), and the API accepts either.
  final String nonce;

  /// Apple only: the code the server exchanges for the refresh token it
  /// revokes when the link or the account goes away.
  final String authorizationCode;

  /// The `redirect_uri` Apple's web flow was run with, which Apple requires
  /// again to exchange [authorizationCode]. Empty where the sign-in was native.
  final String redirectUri;

  /// The name Apple hands over on the first sign-in only, and empty otherwise.
  final String name;
}

/// Thrown when the reader closed the provider's sheet without signing in.
class ProviderSignInCancelled implements Exception {
  const ProviderSignInCancelled();
}

/// Thrown when the provider's sign-in could not produce a token.
class ProviderSignInFailure implements Exception {
  const ProviderSignInFailure(this.message);

  /// Diagnostic only; never shown to the reader.
  final String message;

  @override
  String toString() => 'ProviderSignInFailure($message)';
}

/// The platform's Apple, Google, and Microsoft sign-in.
abstract class ProviderSignIn {
  /// The providers this device offers for the tenant's [providers], in the
  /// order the buttons are shown.
  Future<List<IdentityProvider>> offered(SignInProviders providers);

  /// Runs [provider]'s sign-in with a fresh nonce.
  ///
  /// Throws [ProviderSignInCancelled] or [ProviderSignInFailure].
  Future<ProviderCredential> signIn(
    IdentityProvider provider,
    SignInProviders providers,
  );
}

/// The providers an app with [bundleIdentifier] offers on [platform] for the
/// tenant's [providers], in the order the buttons are shown.
///
/// On iOS, Apple is offered only to the app the tenant's iOS app association
/// names, whose bundle identifier its tokens are accepted for, since the
/// token's audience is the app — never to the `dev` flavor. Google there is
/// offered only where the tenant's iOS client is the one this build
/// registered the URL scheme of (`ios.googleSignInClientId`, passed as
/// [googleIosClientId]), and only beside Apple, as the App Store requires.
///
/// Android has no native Sign in with Apple, so the app runs Apple's web flow
/// with the tenant's Services ID, and the storefront hands Apple's answer back
/// to the app the tenant's Android app association names. Apple is offered
/// there to that app, and to its `dev` flavor, which a storefront running in
/// development hands the answer to as well. The app cannot tell how the
/// storefront runs, so a `dev` build offers it against a production one too,
/// which answers it with an error rather than a token. Android signs in to
/// Google with the web client as its server client ID.
///
/// Microsoft signs in through the system browser with the client the site
/// uses, on Android wherever the tenant offers it, and on iOS only beside
/// Apple, as Google does.
List<IdentityProvider> offeredProviders(
  SignInProviders providers, {
  required TargetPlatform platform,
  required String bundleIdentifier,
  required String googleIosClientId,
}) {
  final google = providers.google;
  final microsoft = providers.microsoftClientId.isNotEmpty;
  final iosApple =
      providers.apple &&
      providers.appleBundleIdentifier.isNotEmpty &&
      providers.appleBundleIdentifier == bundleIdentifier;
  final applicationId = providers.androidApplicationId;
  final androidApple =
      providers.apple &&
      providers.appleServicesId.isNotEmpty &&
      applicationId.isNotEmpty &&
      (bundleIdentifier == applicationId ||
          bundleIdentifier == '$applicationId.dev');
  return switch (platform) {
    TargetPlatform.iOS when iosApple => [
      IdentityProvider.apple,
      if (google != null &&
          google.iosClientId.isNotEmpty &&
          google.iosClientId == googleIosClientId)
        IdentityProvider.google,
      if (microsoft) IdentityProvider.microsoft,
    ],
    TargetPlatform.android => [
      if (androidApple) IdentityProvider.apple,
      if ((google?.webClientId ?? '').isNotEmpty) IdentityProvider.google,
      if (microsoft) IdentityProvider.microsoft,
    ],
    _ => const [],
  };
}

/// Where Apple posts the Android app's web flow back to on the tenant's site
/// at [tenantHost], which hands the answer on to the app as the intent
/// `sign_in_with_apple` waits for.
///
/// The site redirects the answer to `intent://callback` for the application
/// ID the request's `state` names — the `dev` flavor only where the site runs
/// in development, and on a production site only with an `error` the app
/// reports as a failed sign-in — and the plugin's `SignInWithAppleCallback`
/// activity, declared in `AndroidManifest.xml` for the `signinwithapple`
/// scheme, hands it to the sign-in.
///
/// Apple returns only to a Return URL registered on the Services ID, which
/// **Integrations** → **Sign-in** in the tenant console shows beside the
/// site's own.
Uri appleAndroidRedirectUri(String tenantHost) =>
    Uri.parse('https://$tenantHost/api/v1/auth/apple/callback/android');

/// Where Microsoft returns the app with [bundleIdentifier] to, which the
/// tenant registers on its app registration in Microsoft Entra as a redirect
/// URI of the **Mobile and desktop applications** platform.
///
/// The forms are the ones Microsoft's own library uses: the bundle identifier
/// is in the scheme on iOS, and is the host on Android, where an application
/// ID may hold an underscore, which no URI scheme takes. `AndroidManifest.xml`
/// opens `MicrosoftSignInRedirectActivity` at the Android one.
///
/// The identifier is in lower case in both, as [Uri] writes a scheme and a
/// host, so an identifier with a capital is registered in lower case.
Uri microsoftRedirectUri(TargetPlatform platform, String bundleIdentifier) =>
    Uri.parse(
      platform == TargetPlatform.iOS
          ? 'msauth.$bundleIdentifier://auth'
          : 'msauth://$bundleIdentifier/auth',
    );

/// The [ProviderSignIn] this run offers, absent in a widget test that does
/// not sign in with a provider.
class ProviderSignInScope extends InheritedWidget {
  const ProviderSignInScope({super.key, this.signIn, required super.child});

  final ProviderSignIn? signIn;

  static ProviderSignIn? maybeOf(BuildContext context) {
    final scope = context
        .dependOnInheritedWidgetOfExactType<ProviderSignInScope>();
    return scope?.signIn;
  }

  @override
  bool updateShouldNotify(ProviderSignInScope oldWidget) =>
      signIn != oldWidget.signIn;
}
