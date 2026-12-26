import 'package:flutter/widgets.dart' show Locale;
import 'package:flutter_test/flutter_test.dart';
import 'package:publira/auth/auth_failure.dart';
import 'package:publira/auth/auth_failure_copy.dart';
import 'package:publira/catalog/catalog_failure.dart';
import 'package:publira/catalog/catalog_states.dart';
import 'package:publira/l10n/gen/app_messages.dart';

void main() {
  final messages = AppMessages.forLocale(const Locale('en'))!;

  group('authFailureCopy', () {
    test('words an unreachable API and a rate limit for every screen', () {
      expect(
        authFailureCopy(messages, AuthFailureKind.network, 'fallback'),
        messages.errorsRpcUnavailable,
      );
      expect(
        authFailureCopy(messages, AuthFailureKind.rateLimited, 'fallback'),
        messages.errorsRpcRateLimited,
      );
    });

    test('leaves every other kind to the screen', () {
      for (final kind in AuthFailureKind.values) {
        if (kind == AuthFailureKind.network ||
            kind == AuthFailureKind.rateLimited) {
          continue;
        }
        expect(authFailureCopy(messages, kind, 'fallback'), 'fallback');
      }
    });
  });

  group('catalogFailureCopy', () {
    String copyOf(
      CatalogFailureKind kind, {
      String? notSaved,
      String? saveExpired,
    }) => catalogFailureCopy(
      messages,
      CatalogFailure(kind),
      'fallback',
      notSaved: notSaved,
      saveExpired: saveExpired,
    );

    test('names no work of its own for a missing save', () {
      for (final kind in [
        CatalogFailureKind.notSaved,
        CatalogFailureKind.saveExpired,
      ]) {
        expect(copyOf(kind), messages.catalogOfflineNotSaved);
      }
    });

    test('takes the words of a screen of one work for a missing save', () {
      expect(
        copyOf(CatalogFailureKind.notSaved, notSaved: 'not saved'),
        'not saved',
      );
      expect(
        copyOf(CatalogFailureKind.saveExpired, notSaved: 'not saved'),
        'not saved',
      );
      expect(
        copyOf(
          CatalogFailureKind.saveExpired,
          notSaved: 'not saved',
          saveExpired: 'expired',
        ),
        'expired',
      );
    });
  });
}
