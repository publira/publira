import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:publira/auth/account_confirmation.dart';
import 'package:publira/auth/account_confirmation_form.dart';
import 'package:publira/auth/auth_failure.dart';
import 'package:publira/auth/identity_provider.dart';
import 'package:publira/auth/passkey.dart';
import 'package:publira/auth/provider_sign_in.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/l10n/localizations.dart';

import 'support/fake_auth.dart';

void main() {
  late FakeProviderSignIn signIn;
  late FakePasskeyAuthenticator passkeys;

  /// What the step was sent with, in order.
  late List<Object> sent;

  /// Thrown by the step in place of going through.
  Exception? stepFailure;
  ConfirmationResult? result;

  setUp(() {
    signIn = FakeProviderSignIn();
    passkeys = FakePasskeyAuthenticator();
    sent = [];
    stepFailure = null;
    result = null;
  });

  Future<void> send(Object confirmation) async {
    sent.add(confirmation);
    if (stepFailure case final failure?) {
      throw failure;
    }
  }

  Future<void> pumpForm(
    WidgetTester tester,
    AccountConfirmation confirmation,
  ) async {
    final formKey = GlobalKey<FormState>();
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('en'),
        supportedLocales: AppMessages.supportedLocales,
        localizationsDelegates: appLocalizationsDelegates,
        home: ProviderSignInScope(
          signIn: signIn,
          child: PasskeyAuthenticatorScope(
            authenticator: passkeys,
            child: Scaffold(
              body: Form(
                key: formKey,
                child: AccountConfirmationForm(
                  confirmation: confirmation,
                  busy: false,
                  passwordKey: const ValueKey('password'),
                  passwordLabel: 'Current password',
                  submitKey: const ValueKey('submit'),
                  submitLabel: 'Submit',
                  signInKeyPrefix: 'with-',
                  passkeyLabel: 'Confirm with a passkey',
                  providerLabel: (provider) => 'Confirm with ${provider.name}',
                  onChosen: (method) async {
                    if (!formKey.currentState!.validate()) {
                      return;
                    }
                    result = await method.send(
                      withPassword: send,
                      withPasskey: (authenticator) async =>
                          send(await authenticator.authenticate('{}')),
                      withProvider: send,
                    );
                  },
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  Future<void> tapKey(WidgetTester tester, String key) async {
    await tester.tap(find.byKey(ValueKey(key)));
    await tester.pump();
  }

  Matcher refusedAs(ConfirmationRefusal refusal) => isA<ConfirmationRefused>()
      .having((result) => result.refusal, 'refusal', refusal);

  Matcher failedAs(AuthFailureKind kind) =>
      isA<ConfirmationFailed>().having((result) => result.kind, 'kind', kind);

  group('an account with a password', () {
    const confirmation = AccountConfirmation.password();

    testWidgets('sends the step with the password', (tester) async {
      await pumpForm(tester, confirmation);
      await tester.enterText(
        find.byKey(const ValueKey('password')),
        'memberpass',
      );
      await tapKey(tester, 'submit');

      expect(sent, ['memberpass']);
      expect(result, isA<ConfirmationAccepted>());
    });

    testWidgets('sends nothing without one', (tester) async {
      await pumpForm(tester, confirmation);
      await tapKey(tester, 'submit');

      expect(find.text('Enter your password.'), findsOneWidget);
      expect(sent, isEmpty);
      expect(result, isNull);
    });

    testWidgets('is refused for a wrong one', (tester) async {
      stepFailure = const AuthFailure(AuthFailureKind.wrongPassword);
      await pumpForm(tester, confirmation);
      await tester.enterText(find.byKey(const ValueKey('password')), 'wrong');
      await tapKey(tester, 'submit');

      expect(result, refusedAs(ConfirmationRefusal.wrongPassword));
    });
  });

  group('an account without a password', () {
    const confirmation = AccountConfirmation.signIn(SignInProviders.none, [
      IdentityProvider.google,
    ], passkey: true);

    testWidgets('offers its passkey and only the providers linked to it', (
      tester,
    ) async {
      await pumpForm(tester, confirmation);

      expect(find.byKey(const ValueKey('password')), findsNothing);
      expect(find.byKey(const ValueKey('with-passkey')), findsOneWidget);
      expect(find.byKey(const ValueKey('with-google')), findsOneWidget);
      expect(find.byKey(const ValueKey('with-apple')), findsNothing);
    });

    testWidgets('sends the step with a fresh sign-in to the provider', (
      tester,
    ) async {
      await pumpForm(tester, confirmation);
      await tapKey(tester, 'with-google');

      expect(signIn.requested, [IdentityProvider.google]);
      expect(
        sent.single,
        isA<ProviderCredential>().having(
          (credential) => credential.idToken,
          'idToken',
          'google-id-token-1',
        ),
      );
      expect(result, isA<ConfirmationAccepted>());
    });

    testWidgets('is unconfirmed where the provider sign-in fails', (
      tester,
    ) async {
      signIn.failure = const ProviderSignInFailure('no token');
      await pumpForm(tester, confirmation);
      await tapKey(tester, 'with-google');

      expect(sent, isEmpty);
      expect(result, refusedAs(ConfirmationRefusal.unconfirmed));
    });

    testWidgets('is cancelled where the provider sheet is closed', (
      tester,
    ) async {
      signIn.failure = const ProviderSignInCancelled();
      await pumpForm(tester, confirmation);
      await tapKey(tester, 'with-google');

      expect(sent, isEmpty);
      expect(result, isA<ConfirmationCancelled>());
    });

    testWidgets('sends the step with a passkey', (tester) async {
      await pumpForm(tester, confirmation);
      await tapKey(tester, 'with-passkey');

      expect(sent, hasLength(1));
      expect(result, isA<ConfirmationAccepted>());
    });

    for (final (failure, refusal) in const [
      (PasskeyCancelled(), ConfirmationRefusal.passkeyCancelled),
      (PasskeyFailure('no passkey'), ConfirmationRefusal.passkeyFailed),
    ]) {
      testWidgets('is refused as ${refusal.name} by the device', (
        tester,
      ) async {
        passkeys.failure = failure;
        await pumpForm(tester, confirmation);
        await tapKey(tester, 'with-passkey');

        expect(sent, isEmpty);
        expect(result, refusedAs(refusal));
      });
    }

    for (final (kind, refusal) in const [
      (AuthFailureKind.passkeyNotFound, ConfirmationRefusal.passkeyNone),
      (AuthFailureKind.passkeyRefused, ConfirmationRefusal.passkeyFailed),
    ]) {
      testWidgets('is refused as ${refusal.name} by the API', (tester) async {
        stepFailure = AuthFailure(kind);
        await pumpForm(tester, confirmation);
        await tapKey(tester, 'with-passkey');

        expect(result, refusedAs(refusal));
      });
    }

    testWidgets('leaves any other failure to the screen', (tester) async {
      stepFailure = const AuthFailure(AuthFailureKind.network);
      await pumpForm(tester, confirmation);
      await tapKey(tester, 'with-google');
      expect(result, failedAs(AuthFailureKind.network));

      stepFailure = Exception('unread');
      await tapKey(tester, 'with-google');
      expect(result, failedAs(AuthFailureKind.unexpected));
    });
  });
}
