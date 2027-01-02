import 'package:flutter/widgets.dart' show Locale;
import 'package:flutter_test/flutter_test.dart';
import 'package:publira/auth/auth_failure.dart';
import 'package:publira/forms/password_input.dart';
import 'package:publira/l10n/gen/app_messages.dart';

void main() {
  // 25 characters, but 75 bytes: past the 72 the API takes.
  final tooLong = 'パスワード' * 5;

  for (final locale in AppMessages.supportedLocales) {
    group('in ${locale.toLanguageTag()}', () {
      final messages = AppMessages.forLocale(locale)!;

      test('the requirement names the minimum', () {
        expect(newPasswordRequirement(messages), contains('8'));
      });

      test('7 characters are refused with a message naming the minimum', () {
        final refusal = validateNewPassword(messages, 'seven77');

        expect(refusal, messages.authValidationPasswordTooShort(min: 8));
        expect(refusal, contains('8'));
      });

      test('more than 72 bytes are refused as too long', () {
        expect(
          validateNewPassword(messages, tooLong),
          messages.authValidationPasswordTooLong(max: 72),
        );
      });
    });
  }

  group('validateNewPassword', () {
    final messages = AppMessages.forLocale(const Locale('en'))!;

    test('takes 8 characters, counted as code points', () {
      expect(validateNewPassword(messages, 'eight888'), isNull);
      // 8 characters in 24 bytes.
      expect(validateNewPassword(messages, 'パスワードを設定'), isNull);
    });

    test('counts the spaces around a password, as the API does', () {
      expect(validateNewPassword(messages, ' seven7 '), isNull);
    });

    test('takes 72 bytes and no more', () {
      expect(validateNewPassword(messages, 'p' * 72), isNull);
      expect(
        validateNewPassword(messages, 'p' * 73),
        messages.authValidationPasswordTooLong(max: 72),
      );
    });

    test('says why the API refused a password while the field holds it', () {
      for (final (kind, message) in [
        (
          AuthFailureKind.passwordTooShort,
          messages.authValidationPasswordTooShort(min: 8),
        ),
        (
          AuthFailureKind.passwordTooLong,
          messages.authValidationPasswordTooLong(max: 72),
        ),
        (
          AuthFailureKind.passwordTooCommon,
          messages.authValidationPasswordTooCommon,
        ),
      ]) {
        final refused = passwordRefusal(kind, 'accepted-here');

        expect(
          validateNewPassword(messages, 'accepted-here', refused: refused),
          message,
        );
        expect(
          validateNewPassword(messages, 'another-password', refused: refused),
          isNull,
        );
      }
    });

    test('a refusal for anything else is not the password\'s', () {
      expect(passwordRefusal(AuthFailureKind.network, 'accepted-here'), isNull);
      expect(passwordRefusal(null, 'accepted-here'), isNull);
    });
  });
}
