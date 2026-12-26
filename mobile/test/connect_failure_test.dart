import 'package:flutter_test/flutter_test.dart';
import 'package:publira/api/connect_exception.dart';
import 'package:publira/api/connect_failure.dart';
import 'package:publira/api/retry_after.dart';

enum _Kind { network, rateLimited, sessionExpired, gone, own, unexpected }

class _Failure implements RetryAfterFailure {
  const _Failure(this.kind, {this.message = '', this.retryAfter});

  final _Kind kind;
  final String message;
  @override
  final Duration? retryAfter;
}

void main() {
  const wait = Duration(seconds: 30);

  _Failure classify(
    String code, {
    _Kind? gone,
    _Kind? Function(ConnectException error)? other,
  }) => connectFailure(
    ConnectException(code: code, message: 'refused', retryAfter: wait),
    _Failure.new,
    network: _Kind.network,
    rateLimited: _Kind.rateLimited,
    sessionExpired: _Kind.sessionExpired,
    unexpected: _Kind.unexpected,
    gone: gone,
    other: other,
  );

  for (final (code, kind) in [
    ('unavailable', _Kind.network),
    ('deadline_exceeded', _Kind.network),
    ('resource_exhausted', _Kind.rateLimited),
    ('unauthenticated', _Kind.sessionExpired),
    ('not_found', _Kind.gone),
    ('permission_denied', _Kind.gone),
    ('internal', _Kind.unexpected),
  ]) {
    test('$code is ${kind.name}', () {
      final failure = classify(code, gone: _Kind.gone);

      expect(failure.kind, kind);
      expect(failure.message, 'refused');
    });
  }

  test('only a rate limit carries the wait', () {
    expect(classify('resource_exhausted').retryAfter, wait);
    expect(classify('unavailable').retryAfter, isNull);
    expect(classify('internal').retryAfter, isNull);
  });

  test('a target that is gone is unexpected to a repository without the '
      'kind', () {
    expect(classify('not_found').kind, _Kind.unexpected);
  });

  test("a repository's own reading comes before gone and unexpected", () {
    _Kind? own(ConnectException error) =>
        error.code == 'permission_denied' ? _Kind.own : null;

    expect(
      classify('permission_denied', gone: _Kind.gone, other: own).kind,
      _Kind.own,
    );
    expect(
      classify('not_found', gone: _Kind.gone, other: own).kind,
      _Kind.gone,
    );
    expect(classify('internal', other: own).kind, _Kind.unexpected);
  });

  test("a repository's own reading does not replace a shared refusal", () {
    for (final (code, kind) in [
      ('unavailable', _Kind.network),
      ('resource_exhausted', _Kind.rateLimited),
      ('unauthenticated', _Kind.sessionExpired),
    ]) {
      expect(classify(code, other: (_) => _Kind.own).kind, kind);
    }
  });
}
