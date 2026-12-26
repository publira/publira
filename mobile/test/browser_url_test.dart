import 'package:flutter_test/flutter_test.dart';
import 'package:publira/links/browser_url.dart';

void main() {
  test('takes an https URL, without the space around it', () {
    expect(
      browserUrlOf(' https://example.com/terms '),
      Uri.parse('https://example.com/terms'),
    );
  });

  test('takes an http URL only where it is allowed', () {
    expect(browserUrlOf('http://example.com/terms'), isNull);
    expect(
      browserUrlOf('http://example.com/terms', allowHttp: true),
      Uri.parse('http://example.com/terms'),
    );
  });

  for (final raw in [
    '',
    '/terms',
    'https:terms',
    'https://',
    'javascript:alert(1)',
    'intent://example.com/terms',
    'http://[',
  ]) {
    test('refuses "$raw"', () {
      expect(browserUrlOf(raw), isNull);
      expect(browserUrlOf(raw, allowHttp: true), isNull);
    });
  }
}
