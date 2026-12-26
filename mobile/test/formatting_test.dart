import 'dart:ui';

import 'package:flutter_test/flutter_test.dart';
import 'package:publira/l10n/formatting.dart';
import 'package:publira/l10n/gen/app_messages.dart';

void main() {
  test('an integer takes the digit grouping of the catalog locale', () {
    expect(
      AppMessages.forLocale(const Locale('en'))!.formatInteger(1234567),
      '1,234,567',
    );
    expect(
      AppMessages.forLocale(const Locale('ja'))!.formatInteger(1234567),
      '1,234,567',
    );
    expect(AppMessages.forLocale(const Locale('en'))!.formatInteger(0), '0');
  });

  test('a price is written in its currency from its minor unit', () {
    final en = AppMessages.forLocale(const Locale('en'))!;
    expect(en.formatPrice(500, 'JPY'), '¥500');
    expect(en.formatPrice(1234567, 'JPY'), '¥1,234,567');
    expect(en.formatPrice(499, 'USD'), r'$4.99');
    expect(en.formatPrice(500, 'USD'), r'$5.00');
  });

  // Every dollar but the US one says whose it is, and a currency with no
  // symbol of its own is written with its code, as the site writes them.
  test('a price is never written with a symbol another currency has', () {
    final en = AppMessages.forLocale(const Locale('en'))!;
    expect(en.formatPrice(500, 'CAD'), r'CA$5.00');
    expect(en.formatPrice(500, 'AUD'), r'A$5.00');
    expect(en.formatPrice(500, 'CHF'), 'CHF\u00a05.00');
    expect(en.formatPrice(500, 'SEK'), 'SEK\u00a05.00');
    final ja = AppMessages.forLocale(const Locale('ja'))!;
    expect(ja.formatPrice(500, 'JPY'), '¥500');
    expect(ja.formatPrice(500, 'CAD'), r'CA$5.00');
  });

  test('a rating average always has one decimal place', () {
    final en = AppMessages.forLocale(const Locale('en'))!;
    expect(en.formatRatingAverage(4), '4.0');
    expect(en.formatRatingAverage(3.25), '3.3');
    expect(en.formatRatingAverage(4.96), '5.0');
  });

  test('a whole percentage is written the way the locale writes one', () {
    expect(AppMessages.forLocale(const Locale('en'))!.formatPercent(10), '10%');
    expect(AppMessages.forLocale(const Locale('ja'))!.formatPercent(25), '25%');
  });

  test('a tax rate keeps the fraction a reduced rate has', () {
    final en = AppMessages.forLocale(const Locale('en'))!;
    expect(en.formatBasisPoints(1000), '10%');
    expect(en.formatBasisPoints(800), '8%');
    expect(en.formatBasisPoints(750), '7.5%');
    expect(en.formatBasisPoints(1025), '10.25%');
  });

  test('a price standing alone says it includes tax in every locale', () {
    String offered(Locale locale) => AppMessages.forLocale(
      locale,
    )!.formatOfferedPrice(1100, 'JPY', taxIncluded: true);

    expect(offered(const Locale('en')), '¥1,100 incl. tax');
    expect(offered(const Locale('ja')), contains('税込'));
    expect(offered(const Locale('ko')), contains('세금 포함'));
    expect(
      offered(const Locale.fromSubtags(languageCode: 'zh', scriptCode: 'Hans')),
      contains('含税'),
    );
    expect(
      offered(const Locale.fromSubtags(languageCode: 'zh', scriptCode: 'Hant')),
      contains('含稅'),
    );
    expect(
      AppMessages.forLocale(
        const Locale('en'),
      )!.formatOfferedPrice(1100, 'JPY', taxIncluded: false),
      '¥1,100',
    );
  });

  test('a byte count takes the largest unit that keeps it whole', () {
    final en = AppMessages.forLocale(const Locale('en'))!;
    expect(en.formatByteSize(0), '0 B');
    expect(en.formatByteSize(1536), '2 KB');
    expect(en.formatByteSize(12897485), '12.3 MB');
    expect(en.formatByteSize(512 * 1024 * 1024), '512 MB');
    expect(en.formatByteSize(3 * 1024 * 1024 * 1024 ~/ 2), '1.5 GB');
  });

  test('a list of names is joined the way the locale writes one', () {
    final en = AppMessages.forLocale(const Locale('en'))!;
    expect(en.formatList(const []), '');
    expect(en.formatList(const ['Alice']), 'Alice');
    expect(en.formatList(const ['Alice', 'Bob']), 'Alice and Bob');
    expect(
      en.formatList(const ['Alice', 'Bob', 'Carol']),
      'Alice, Bob, and Carol',
    );
    expect(
      en.formatList(const ['Alice', 'Bob', 'Carol', 'Dave']),
      'Alice, Bob, Carol, and Dave',
    );

    final ja = AppMessages.forLocale(const Locale('ja'))!;
    expect(ja.formatList(const ['Alice', 'Bob']), 'Alice、Bob');
    expect(ja.formatList(const ['Alice', 'Bob', 'Carol']), 'Alice、Bob、Carol');

    final ko = AppMessages.forLocale(const Locale('ko'))!;
    expect(ko.formatList(const ['Alice', 'Bob']), 'Alice 및 Bob');
    expect(
      ko.formatList(const ['Alice', 'Bob', 'Carol']),
      'Alice, Bob 및 Carol',
    );
  });

  test('details are set apart rather than read as a list', () {
    final en = AppMessages.forLocale(const Locale('en'))!;
    expect(en.formatDetails(const []), '');
    expect(en.formatDetails(const ['Rental']), 'Rental');
    expect(
      en.formatDetails(const ['Rental', 'Paid ¥100', 'No expiry']),
      'Rental · Paid ¥100 · No expiry',
    );
  });

  test('an episode number takes the digit grouping of the catalog locale', () {
    final en = AppMessages.forLocale(const Locale('en'))!;
    expect(en.commonEpisodeNumber(number: 1), '#1');
    expect(en.commonEpisodeNumber(number: 1200), '#1,200');
  });

  test('a formatted value reaches the message as its placeholder', () {
    final messages = AppMessages.forLocale(const Locale('en'))!;
    expect(
      messages.downloadsUsage(
        used: messages.formatByteSize(1536),
        capacity: messages.formatByteSize(512 * 1024 * 1024),
      ),
      '2 KB of 512 MB used',
    );
  });

  test('a weekday is named in the catalog locale', () {
    final en = AppMessages.forLocale(const Locale('en'))!;
    expect(en.formatWeekday(0), 'Sunday');
    expect(en.formatWeekday(1), 'Monday');
    expect(en.formatWeekday(6), 'Saturday');
    expect(en.formatWeekday(9), '9');
  });
}
