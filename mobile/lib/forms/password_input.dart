import 'dart:convert';

import 'package:publira/auth/auth_failure.dart';
import 'package:publira/l10n/gen/app_messages.dart';

/// The fewest characters the API lets a new password have,
/// `MinPasswordLength` in `server/internal/auth`. A character is a Unicode
/// code point there, which is what [String.runes] counts.
const minPasswordLength = 8;

/// The most UTF-8 bytes the API lets a new password have, `MaxPasswordBytes`
/// in `server/internal/auth`: bcrypt hashes no more than that.
const maxPasswordBytes = 72;

/// A new password the API refused, kept with the password it refused so the
/// field says why for as long as it still holds that one.
typedef PasswordRefusal = ({String password, AuthFailureKind kind});

/// The refusal [failure] is for [password], or `null` when [failure] is not
/// one the API makes for the password itself.
PasswordRefusal? passwordRefusal(AuthFailureKind? failure, String password) =>
    switch (failure) {
      final kind?
          when kind == AuthFailureKind.passwordTooShort ||
              kind == AuthFailureKind.passwordTooLong ||
              kind == AuthFailureKind.passwordTooCommon =>
        (password: password, kind: kind),
      _ => null,
    };

/// What a field that sets a new password says beneath it before anything is
/// typed: the length the API takes.
String newPasswordRequirement(AppMessages messages) =>
    messages.authPasswordRequirement(min: minPasswordLength);

/// Why [value] is not a password a form that sets one can send, or `null`
/// when it is one.
///
/// The API takes a password of whitespace alone as missing, and counts the
/// length of any other as typed, untrimmed. [refused] is the API's own
/// refusal of a password, given again for as long as the field holds that
/// password; only the API knows which passwords are too common.
String? validateNewPassword(
  AppMessages messages,
  String value, {
  PasswordRefusal? refused,
}) {
  if (value.trim().isEmpty) {
    return messages.authValidationPasswordRequired;
  }
  final refusedKind = refused?.password == value ? refused?.kind : null;
  if (value.runes.length < minPasswordLength ||
      refusedKind == AuthFailureKind.passwordTooShort) {
    return messages.authValidationPasswordTooShort(min: minPasswordLength);
  }
  if (utf8.encode(value).length > maxPasswordBytes ||
      refusedKind == AuthFailureKind.passwordTooLong) {
    return messages.authValidationPasswordTooLong(max: maxPasswordBytes);
  }
  if (refusedKind == AuthFailureKind.passwordTooCommon) {
    return messages.authValidationPasswordTooCommon;
  }
  return null;
}

/// Why [value] does not repeat [password], or `null` when it does.
String? validatePasswordConfirmation(
  AppMessages messages,
  String value, {
  required String password,
}) {
  if (value.isEmpty) {
    return messages.authValidationPasswordConfirmRequired;
  }
  if (value != password) {
    return messages.authValidationPasswordMismatch;
  }
  return null;
}
