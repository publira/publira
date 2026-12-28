import 'package:flutter_test/flutter_test.dart';
import 'package:publira/api/gen/publira/v1/auth.pb.dart' as pb;
import 'package:publira/api/gen/publira/v1/tenant.pb.dart' as pb;
import 'package:publira/api/error_details.dart';
import 'package:publira/auth/auth_failure.dart';
import 'package:publira/auth/auth_session.dart';
import 'package:publira/auth/http_auth_repository.dart';
import 'package:publira/auth/identity_provider.dart';
import 'package:publira/auth/provider_sign_in.dart';
import 'package:publira/auth/step_confirmation.dart';
import 'package:publira/auth/two_step_verification.dart';
import 'package:publira/config.dart';

import 'support/connect_fixture_server.dart';

void main() {
  late ConnectFixtureServer server;
  late HttpAuthRepository auth;

  const member = AuthSession(
    accessToken: ConnectFixtureServer.memberAccessToken,
    userPublicId: ConnectFixtureServer.memberPublicId,
    userName: ConnectFixtureServer.memberName,
  );

  /// The member's password, which confirms an unlink.
  const password = ConfirmedByPassword(ConnectFixtureServer.memberPassword);

  /// A Google token for [email] the fixture accepts once, for its nonce.
  ProviderCredential issueGoogleToken({
    required String email,
    String subject = 'google-subject-1',
    String idToken = 'google-id-token-1',
    String nonce = 'google-nonce-1',
  }) {
    server.idTokens[idToken] = FixtureIdToken(
      provider: pb.IdentityProvider.IDENTITY_PROVIDER_GOOGLE,
      subject: subject,
      email: email,
      nonce: nonce,
    );
    return ProviderCredential(
      provider: IdentityProvider.google,
      idToken: idToken,
      nonce: nonce,
    );
  }

  Matcher failsWith(AuthFailureKind kind) => throwsA(
    isA<AuthFailure>().having((failure) => failure.kind, 'kind', kind),
  );

  setUp(() async {
    server = ConnectFixtureServer()
      ..appleSignIn = pb.TenantAppleSignIn()
      ..iosAppBundleIdentifier = 'com.example.reader'
      ..googleSignIn = pb.TenantGoogleSignIn(
        webClientId: '1-web.apps.googleusercontent.com',
        iosClientId: '1-ios.apps.googleusercontent.com',
      )
      ..microsoftSignIn = pb.TenantMicrosoftSignIn(
        clientId: '11111111-2222-3333-4444-555555555555',
      );
    await server.start();
    auth = HttpAuthRepository(
      config: AppConfig(baseUrl: server.baseUrl, tenantHost: 'localhost'),
    );
  });

  tearDown(() async {
    await server.close();
  });

  group('fieldViolationDetailsOf', () {
    test('reads the fields a BadRequest detail names', () {
      expect(
        fieldViolationDetailsOf([
          {'type': 'google.rpc.ErrorInfo', 'value': 'CgA'},
          ConnectFixtureServer.badRequestDetail('agreed_page_version_ids'),
        ]),
        [(field: 'agreed_page_version_ids', reason: '')],
      );
    });

    test('reads the reason a violation carries', () {
      expect(
        fieldViolationDetailsOf([
          ConnectFixtureServer.badRequestDetail(
            'new_password',
            reason: passwordTooShortReason,
          ),
        ]),
        [(field: 'new_password', reason: passwordTooShortReason)],
      );
    });

    test('skips a detail that does not decode', () {
      expect(
        fieldViolationDetailsOf([
          {'type': 'google.rpc.BadRequest', 'value': 'CgUKA2Zv'},
        ]),
        isEmpty,
      );
      expect(fieldViolationDetailsOf(null), isEmpty);
    });
  });

  test('readSignInProviders reads the providers the tenant enables', () async {
    expect(
      await auth.readSignInProviders(),
      const SignInProviders(
        apple: true,
        appleBundleIdentifier: 'com.example.reader',
        google: GoogleSignInClients(
          webClientId: '1-web.apps.googleusercontent.com',
          iosClientId: '1-ios.apps.googleusercontent.com',
        ),
        microsoftClientId: '11111111-2222-3333-4444-555555555555',
      ),
    );

    server
      ..appleSignIn = null
      ..googleSignIn = null
      ..microsoftSignIn = null
      ..iosAppBundleIdentifier = null;
    expect(await auth.readSignInProviders(), SignInProviders.none);
  });

  test('readSignInProviders reads the Services ID and the Android app the '
      'storefront hands Apple\'s answer to', () async {
    server
      ..appleSignIn = pb.TenantAppleSignIn(
        servicesId: ' com.example.reader.web ',
      )
      ..androidApplicationId = 'com.example.reader';

    final providers = await auth.readSignInProviders();

    expect(providers.appleServicesId, 'com.example.reader.web');
    expect(providers.androidApplicationId, 'com.example.reader');
    expect(providers.appleBundleIdentifier, 'com.example.reader');
  });

  test(
    'a Google account the site linked signs in to the same account',
    () async {
      // The site linked the member's Google account when it created the
      // account, so the app's token finds it by the provider's subject.
      server.memberIdentities[pb.IdentityProvider.IDENTITY_PROVIDER_GOOGLE] =
          const FixtureIdToken(
            provider: pb.IdentityProvider.IDENTITY_PROVIDER_GOOGLE,
            subject: 'google-subject-1',
            email: 'another-address@example.com',
            nonce: '',
          );

      final session = await auth.signInWithProvider(
        issueGoogleToken(email: 'another-address@example.com'),
      );

      expect(session.accessToken, ConnectFixtureServer.memberAccessToken);
      expect(session.userPublicId, ConnectFixtureServer.memberPublicId);
      final sent = server.requestsOf(pb.LoginWithIdTokenRequest.new).single;
      expect(sent.provider, pb.IdentityProvider.IDENTITY_PROVIDER_GOOGLE);
      expect(sent.idToken, 'google-id-token-1');
      expect(sent.nonce, 'google-nonce-1');
      expect(sent.hasAuthorizationCode(), isFalse);
    },
  );

  test('signInWithProvider sends Apple the code and the name it handed '
      'over', () async {
    server.idTokens['apple-id-token'] = const FixtureIdToken(
      provider: pb.IdentityProvider.IDENTITY_PROVIDER_APPLE,
      subject: 'apple-subject',
      email: ConnectFixtureServer.memberEmail,
      nonce: 'raw-nonce',
    );

    await auth.signInWithProvider(
      const ProviderCredential(
        provider: IdentityProvider.apple,
        idToken: 'apple-id-token',
        nonce: 'raw-nonce',
        authorizationCode: 'apple-code',
        name: 'Taylor Reader',
      ),
    );

    final sent = server.requestsOf(pb.LoginWithIdTokenRequest.new).single;
    expect(sent.provider, pb.IdentityProvider.IDENTITY_PROVIDER_APPLE);
    expect(sent.nonce, 'raw-nonce');
    expect(sent.authorizationCode, 'apple-code');
    expect(sent.name, 'Taylor Reader');
    expect(sent.hasRedirectUri(), isFalse);
  });

  test('a Microsoft account that carries no address links, signs in, and '
      'unlinks', () async {
    const microsoft = pb.IdentityProvider.IDENTITY_PROVIDER_MICROSOFT;
    ProviderCredential issue(String nonce) {
      server.idTokens['microsoft-$nonce'] = FixtureIdToken(
        provider: microsoft,
        subject: 'microsoft-subject',
        email: '',
        nonce: nonce,
      );
      return ProviderCredential(
        provider: IdentityProvider.microsoft,
        idToken: 'microsoft-$nonce',
        nonce: nonce,
      );
    }

    await auth.linkIdentity(member, issue('link'));
    final linked = (await auth.readLinkedIdentities(member)).identities.single;
    expect(linked.provider, IdentityProvider.microsoft);
    expect(linked.email, isEmpty);

    final session = await auth.signInWithProvider(issue('sign-in'));
    expect(session.userPublicId, ConnectFixtureServer.memberPublicId);
    final sent = server.requestsOf(pb.LoginWithIdTokenRequest.new).single;
    expect(sent.provider, microsoft);
    expect(sent.nonce, 'sign-in');

    await auth.unlinkIdentity(member, IdentityProvider.microsoft, password);
    expect((await auth.readLinkedIdentities(member)).identities, isEmpty);
  });

  test('signInWithProvider holds the icon the account shows', () async {
    server.memberIconPath =
        '/images/users/0190a0c0-0000-7000-8000-000000000004';

    final session = await auth.signInWithProvider(
      issueGoogleToken(email: ConnectFixtureServer.memberEmail),
    );

    expect(
      session.userIconUrl,
      Uri.parse(
        '${server.baseUrl}/images/users/0190a0c0-0000-7000-8000-000000000004',
      ),
    );
  });

  test(
    'signInWithProvider answers the challenge of an account that holds an '
    'authenticator, the provider standing in for the password alone',
    () async {
      server.memberMfaEnabled = true;

      await expectLater(
        auth.signInWithProvider(
          issueGoogleToken(email: ConnectFixtureServer.memberEmail),
        ),
        throwsA(
          isA<TwoStepVerificationRequired>().having(
            (required) => required.challenge.token,
            'challenge',
            ConnectFixtureServer.mfaChallengeToken,
          ),
        ),
      );
      expect(server.spentNonces, contains('google-nonce-1'));
    },
  );

  test('an Apple account the site linked signs in to the same account from '
      'the Android app, with the redirect its code is exchanged at', () async {
    // The site linked the member's Apple account through the Services ID, and
    // the Android app's web flow is issued to the same one.
    server.memberIdentities[pb.IdentityProvider.IDENTITY_PROVIDER_APPLE] =
        const FixtureIdToken(
          provider: pb.IdentityProvider.IDENTITY_PROVIDER_APPLE,
          subject: 'apple-subject-1',
          email: 'relay@privaterelay.appleid.com',
          nonce: '',
        );
    server.idTokens['apple-id-token'] = const FixtureIdToken(
      provider: pb.IdentityProvider.IDENTITY_PROVIDER_APPLE,
      subject: 'apple-subject-1',
      email: 'relay@privaterelay.appleid.com',
      nonce: 'raw-nonce',
    );

    final session = await auth.signInWithProvider(
      const ProviderCredential(
        provider: IdentityProvider.apple,
        idToken: 'apple-id-token',
        nonce: 'raw-nonce',
        authorizationCode: 'apple-code',
        redirectUri: 'https://localhost/api/v1/auth/apple/callback/android',
      ),
    );

    expect(session.userPublicId, ConnectFixtureServer.memberPublicId);
    final sent = server.requestsOf(pb.LoginWithIdTokenRequest.new).single;
    expect(sent.authorizationCode, 'apple-code');
    expect(
      sent.redirectUri,
      'https://localhost/api/v1/auth/apple/callback/android',
    );
  });

  test('a first sign-in the tenant asks consent for is consentRequired, and '
      'the same token signs up with it', () async {
    server.termsPage = pb.TenantLegalPage(
      slug: '/terms',
      title: 'Terms',
      versionId: 'terms-v1',
    );
    final credential = issueGoogleToken(email: 'new-reader@example.com');

    await expectLater(
      auth.signInWithProvider(credential),
      failsWith(AuthFailureKind.consentRequired),
    );
    final session = await auth.signInWithProvider(
      credential,
      birthDate: '2000-01-02',
      agreedPageVersionIds: ['terms-v1'],
    );

    expect(session.accessToken, ConnectFixtureServer.signedUpAccessToken);
    final signup = server.signups['new-reader@example.com']!;
    expect(signup.agreedPageVersionIds, ['terms-v1']);
    expect(signup.birthDate, '2000-01-02');
  });

  test('signInWithProvider maps a provider the tenant turned off to '
      'providerRefused', () async {
    server.googleSignIn = null;

    await expectLater(
      auth.signInWithProvider(issueGoogleToken(email: 'a@example.com')),
      failsWith(AuthFailureKind.providerRefused),
    );
  });

  test('signInWithProvider tells a suspended account apart by its reason, '
      'and reads a refusal without one as providerRefused', () async {
    server.memberSignInRefusal = 'ACCOUNT_SUSPENDED';
    final credential = issueGoogleToken(
      email: ConnectFixtureServer.memberEmail,
    );

    await expectLater(
      auth.signInWithProvider(credential),
      failsWith(AuthFailureKind.accountSuspended),
    );

    server.memberSignInRefusal = '';

    await expectLater(
      auth.signInWithProvider(credential),
      failsWith(AuthFailureKind.providerRefused),
    );
  });

  test('readLinkedIdentities reads the links and whether there is a '
      'password', () async {
    server
      ..memberHasPassword = false
      ..memberIdentities[pb.IdentityProvider.IDENTITY_PROVIDER_GOOGLE] =
          const FixtureIdToken(
            provider: pb.IdentityProvider.IDENTITY_PROVIDER_GOOGLE,
            subject: 'google-subject-1',
            email: 'member@gmail.example',
            nonce: '',
          );

    final linked = await auth.readLinkedIdentities(member);

    expect(linked.hasPassword, isFalse);
    expect(linked.keepsLast, isTrue);
    expect(linked.identities.single.provider, IdentityProvider.google);
    expect(linked.identities.single.email, 'member@gmail.example');
    expect(
      linked.identities.single.linkedAt,
      DateTime.utc(2026, 1, 2, 3, 4, 5),
    );
  });

  test('unlinkIdentity maps the last way in to lastSignInMethod, and one '
      'already gone to success', () async {
    server
      ..memberHasPassword = false
      ..memberIdentities[pb.IdentityProvider.IDENTITY_PROVIDER_GOOGLE] =
          const FixtureIdToken(
            provider: pb.IdentityProvider.IDENTITY_PROVIDER_GOOGLE,
            subject: 'google-subject-1',
            email: 'member@gmail.example',
            nonce: '',
          );

    await expectLater(
      auth.unlinkIdentity(member, IdentityProvider.google, password),
      failsWith(AuthFailureKind.lastSignInMethod),
    );
    await auth.unlinkIdentity(member, IdentityProvider.apple, password);

    server.memberHasPassword = true;
    await auth.unlinkIdentity(member, IdentityProvider.google, password);
    expect(server.memberIdentities, isEmpty);
  });

  group('linkIdentity', () {
    test('links a Google account under another address, which then signs in '
        'to the same account', () async {
      await auth.linkIdentity(
        member,
        issueGoogleToken(email: 'reader@gmail.example'),
      );

      final sent = server.requestsOf(pb.LinkIdentityRequest.new).single;
      expect(sent.provider, pb.IdentityProvider.IDENTITY_PROVIDER_GOOGLE);
      expect(sent.idToken, 'google-id-token-1');
      expect(sent.nonce, 'google-nonce-1');
      expect(sent.hasAuthorizationCode(), isFalse);
      expect(
        server
            .memberIdentities[pb.IdentityProvider.IDENTITY_PROVIDER_GOOGLE]
            ?.email,
        'reader@gmail.example',
      );

      final session = await auth.signInWithProvider(
        issueGoogleToken(
          email: 'reader@gmail.example',
          idToken: 'google-id-token-2',
          nonce: 'google-nonce-2',
        ),
      );
      expect(session.userPublicId, ConnectFixtureServer.memberPublicId);
    });

    test(
      'sends Apple the code and the redirect its web flow ran with',
      () async {
        server.idTokens['apple-id-token'] = const FixtureIdToken(
          provider: pb.IdentityProvider.IDENTITY_PROVIDER_APPLE,
          subject: 'apple-subject',
          email: 'abc123@privaterelay.appleid.com',
          nonce: 'raw-nonce',
        );

        await auth.linkIdentity(
          member,
          ProviderCredential(
            provider: IdentityProvider.apple,
            idToken: 'apple-id-token',
            nonce: 'raw-nonce',
            authorizationCode: 'apple-code',
            redirectUri: appleAndroidRedirectUri('localhost').toString(),
            name: 'Taylor Reader',
          ),
        );

        // LinkIdentityRequest has no name field, so decoding the request
        // strictly already fails on one sent.
        final sent = server.requestsOf(pb.LinkIdentityRequest.new).single;
        expect(sent.provider, pb.IdentityProvider.IDENTITY_PROVIDER_APPLE);
        expect(sent.authorizationCode, 'apple-code');
        expect(
          sent.redirectUri,
          'https://localhost/api/v1/auth/apple/callback/android',
        );
      },
    );

    test('maps a Google account another reader signs in with to '
        'linkedToAnotherAccount', () async {
      server.otherReaderSubjects.add('google-subject-1');

      await expectLater(
        auth.linkIdentity(member, issueGoogleToken(email: 'a@gmail.example')),
        failsWith(AuthFailureKind.linkedToAnotherAccount),
      );
      expect(server.memberIdentities, isEmpty);
    });

    test('maps a provider the account already has linked to '
        'providerAlreadyLinked', () async {
      server.memberIdentities[pb.IdentityProvider.IDENTITY_PROVIDER_GOOGLE] =
          const FixtureIdToken(
            provider: pb.IdentityProvider.IDENTITY_PROVIDER_GOOGLE,
            subject: 'google-subject-0',
            email: 'member@gmail.example',
            nonce: '',
          );

      await expectLater(
        auth.linkIdentity(member, issueGoogleToken(email: 'b@gmail.example')),
        failsWith(AuthFailureKind.providerAlreadyLinked),
      );
    });

    test('maps a token the API cannot verify, and a nonce already spent, to '
        'invalidInput', () async {
      await expectLater(
        auth.linkIdentity(
          member,
          const ProviderCredential(
            provider: IdentityProvider.google,
            idToken: 'forged-token',
            nonce: 'google-nonce-1',
          ),
        ),
        failsWith(AuthFailureKind.invalidInput),
      );

      server.spentNonces.add('google-nonce-1');
      await expectLater(
        auth.linkIdentity(member, issueGoogleToken(email: 'c@gmail.example')),
        failsWith(AuthFailureKind.invalidInput),
      );
    });

    test('maps a provider the tenant turned off to providerRefused', () async {
      server.googleSignIn = null;

      await expectLater(
        auth.linkIdentity(member, issueGoogleToken(email: 'd@gmail.example')),
        failsWith(AuthFailureKind.providerRefused),
      );
    });

    test(
      'maps a session the API no longer accepts to sessionExpired',
      () async {
        server.activeAccessToken = 'another-session';

        await expectLater(
          auth.linkIdentity(member, issueGoogleToken(email: 'e@gmail.example')),
          failsWith(AuthFailureKind.sessionExpired),
        );
      },
    );
  });

  test('deleteAccountWithProvider confirms with a token of the linked '
      'account', () async {
    server
      ..memberHasPassword = false
      ..memberIdentities[pb.IdentityProvider.IDENTITY_PROVIDER_GOOGLE] =
          const FixtureIdToken(
            provider: pb.IdentityProvider.IDENTITY_PROVIDER_GOOGLE,
            subject: 'google-subject-1',
            email: 'member@gmail.example',
            nonce: '',
          );

    await expectLater(
      auth.deleteAccountWithProvider(
        member,
        issueGoogleToken(
          email: 'someone-else@example.com',
          subject: 'google-subject-2',
          idToken: 'other-token',
        ),
      ),
      failsWith(AuthFailureKind.invalidInput),
    );
    // The API answers a token it cannot verify as it answers an ended
    // session; GetMe still accepting the session makes it the token's fault.
    await expectLater(
      auth.deleteAccountWithProvider(
        member,
        const ProviderCredential(
          provider: IdentityProvider.google,
          idToken: 'forged-token',
          nonce: 'google-nonce-1',
        ),
      ),
      failsWith(AuthFailureKind.invalidInput),
    );
    expect(server.memberDeleted, isFalse);
    await auth.deleteAccountWithProvider(
      member,
      issueGoogleToken(email: 'member@gmail.example'),
    );

    expect(server.memberDeleted, isTrue);
  });

  group('requestEmailChangeWithProvider', () {
    setUp(() {
      server
        ..memberHasPassword = false
        ..memberIdentities[pb.IdentityProvider.IDENTITY_PROVIDER_GOOGLE] =
            const FixtureIdToken(
              provider: pb.IdentityProvider.IDENTITY_PROVIDER_GOOGLE,
              subject: 'google-subject-1',
              email: 'member@gmail.example',
              nonce: '',
            );
    });

    Future<void> requestWith(ProviderCredential credential) =>
        auth.requestEmailChangeWithProvider(
          member,
          currentEmail: ConnectFixtureServer.memberEmail,
          newEmail: 'moved@example.com',
          credential: credential,
        );

    test('confirms with a token of the linked account', () async {
      await requestWith(issueGoogleToken(email: 'member@gmail.example'));

      expect(server.requestedEmailChanges, ['moved@example.com']);
    });

    test('maps a token of another account to invalidInput', () async {
      await expectLater(
        requestWith(
          issueGoogleToken(
            email: 'someone-else@example.com',
            subject: 'google-subject-2',
          ),
        ),
        failsWith(AuthFailureKind.invalidInput),
      );
      expect(server.requestedEmailChanges, isEmpty);
    });

    test('maps a token the API cannot verify to invalidInput while the '
        'session is still accepted', () async {
      await expectLater(
        requestWith(
          const ProviderCredential(
            provider: IdentityProvider.google,
            idToken: 'forged-token',
            nonce: 'google-nonce-1',
          ),
        ),
        failsWith(AuthFailureKind.invalidInput),
      );
    });

    test(
      'maps a session the API no longer accepts to sessionExpired',
      () async {
        server.activeAccessToken = 'another-session';

        await expectLater(
          requestWith(issueGoogleToken(email: 'member@gmail.example')),
          failsWith(AuthFailureKind.sessionExpired),
        );
      },
    );

    test('tells an address the tenant does not accept apart', () async {
      await expectLater(
        auth.requestEmailChangeWithProvider(
          member,
          currentEmail: ConnectFixtureServer.memberEmail,
          newEmail: ConnectFixtureServer.disposableEmail,
          credential: issueGoogleToken(email: 'member@gmail.example'),
        ),
        failsWith(AuthFailureKind.emailDisposableDomain),
      );
      expect(server.requestedEmailChanges, isEmpty);
    });
  });
}
