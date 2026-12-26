import 'dart:math';

import 'package:intl/intl.dart';
import 'package:publira/l10n/gen/app_messages.dart';
import 'package:publira/models/series_item.dart';

/// The symbol CLDR's root locale writes each currency a payment provider
/// declares with, for those whose symbol is not their code: the one
/// `Intl.NumberFormat` writes on the site, and one no two currencies share.
/// Any other currency is written with its code.
const _currencySymbols = {
  'AUD': r'A$',
  'BRL': r'R$',
  'CAD': r'CA$',
  'EUR': '€',
  'GBP': '£',
  'HKD': r'HK$',
  'ILS': '₪',
  'INR': '₹',
  'JPY': '¥',
  'KRW': '₩',
  'MXN': r'MX$',
  'NZD': r'NZ$',
  'PHP': '₱',
  'USD': r'$',
};

/// Values rendered the way the catalog's locale writes them.
///
/// A message that inserts a number without a numeric function such as
/// `:integer` takes it as a `String`, so a screen formats the number here and
/// hands the result to the message. A variable a numeric function takes is a
/// `num` parameter instead, formatted by the message itself.
extension AppMessagesFormatting on AppMessages {
  /// [value] with the digit grouping of this locale — `1,234` under `en-US`.
  String formatInteger(int value) =>
      NumberFormat.decimalPattern(intlLocale).format(value);

  /// [average], a mean of reader ratings, always with one decimal place —
  /// `4.0` under `en-US` — the way the site writes one.
  String formatRatingAverage(double average) =>
      NumberFormat.decimalPatternDigits(
        locale: intlLocale,
        decimalDigits: 1,
      ).format(average);

  /// [amount], an integer in the minor unit of [currency] the way the API
  /// sends every price, written as that currency in this locale — `500` is
  /// `¥500` in JPY, `$5.00` in USD, and `CA$5.00` in CAD under `en-US`.
  ///
  /// The symbol is the one in [_currencySymbols], or the code itself. `intl`'s
  /// own simple symbols write CAD and AUD as `$` too, which would show a
  /// Canadian price as if it were in US dollars.
  String formatPrice(int amount, String currency) {
    final format = NumberFormat.currency(
      locale: intlLocale,
      name: currency,
      symbol: _currencySymbols[currency] ?? '$currency\u00a0',
    );
    return format.format(amount / pow(10, format.decimalDigits ?? 0));
  }

  /// [amount] as [formatPrice] writes it, saying it includes tax where
  /// [taxIncluded] does. For a price that stands alone: a sentence naming a
  /// price has a `*_tax_included` message of its own, since where the words go
  /// differs by language.
  String formatOfferedPrice(
    int amount,
    String currency, {
    required bool taxIncluded,
  }) {
    final price = formatPrice(amount, currency);
    return taxIncluded ? commonPriceTaxIncluded(price: price) : price;
  }

  /// [bps], a rate in basis points the way the API sends a tax rate, written
  /// the way this locale writes a percentage — `10%`, `7.5%`.
  String formatBasisPoints(int bps) {
    final format = NumberFormat.percentPattern(intlLocale)
      ..maximumFractionDigits = 2;
    return format.format(bps / 10000);
  }

  /// [percent], a whole percentage the way the API sends a discount, written
  /// the way this locale writes a percentage — `10%` under `en-US`.
  String formatPercent(int percent) =>
      NumberFormat.percentPattern(intlLocale).format(percent / 100);

  /// [bytes] in the largest binary unit that keeps the number at one or more,
  /// with one decimal place from a megabyte up — `12.3 MB` under `en-US`.
  ///
  /// Binary units are what the offline byte limit is stated in, so it reads
  /// back as a round `512 MB`.
  String formatByteSize(int bytes) {
    const units = ['B', 'KB', 'MB', 'GB'];
    var value = bytes.toDouble();
    var unit = 0;
    while (value >= 1024 && unit < units.length - 1) {
      value /= 1024;
      unit++;
    }
    final digits = unit < 2 || value == value.roundToDouble() ? 0 : 1;
    final number = NumberFormat.decimalPatternDigits(
      locale: intlLocale,
      decimalDigits: digits,
    ).format(value);
    return '$number ${units[unit]}';
  }

  /// [value] as the date and time this locale writes them, in the zone the
  /// device is set to.
  ///
  /// The site renders the same timestamp in the tenant's display zone, because
  /// a visitor of a tenant's site is reading that tenant's clock. A phone is
  /// somewhere, and every other time on it reads in the zone its holder set,
  /// so the app follows the device instead.
  ///
  /// The symbols ship in `flutter_localizations`, and `material_ui`'s
  /// delegate loads them for every locale it ships; the app installs it
  /// alongside its own catalog (`lib/l10n/localizations.dart`).
  String formatDateTime(DateTime value) =>
      DateFormat.yMMMd(intlLocale).add_jm().format(value.toLocal());

  /// [value] as its weekday, month, day, and time, with no year — `Sun, Oct
  /// 12, 11:59 PM` under `en-US` — in the zone the device is set to, for the
  /// reason [formatDateTime] gives.
  ///
  /// It is for an instant close enough that the year goes without saying and
  /// the day of the week is what a reader plans by, such as the end of a free
  /// window.
  String formatDateTimeWithWeekday(DateTime value) =>
      DateFormat.MMMEd(intlLocale).add_jm().format(value.toLocal());

  /// The day [value] falls on, written the way this locale writes a date, in
  /// the zone the device is set to for the reason [formatDateTime] gives. It
  /// is for an instant whose time of day the reader does not act on, such as
  /// the day a plan renews.
  String formatDate(DateTime value) =>
      DateFormat.yMMMd(intlLocale).format(value.toLocal());

  /// A calendar date with no instant behind it, such as a birth date, written
  /// the way this locale writes one. [date] is read by its fields, so no zone
  /// can move it onto the day before.
  String formatCalendarDate(DateTime date) =>
      DateFormat.yMMMd(intlLocale).format(date);

  /// A calendar month given as the API's `YYYY-MM`, written the way this
  /// locale names a month of a year — `December 2025` under `en-US` — and
  /// [period] itself when it is not one.
  String formatCalendarMonth(String period) {
    final match = RegExp(r'^(\d{4})-(\d{2})$').firstMatch(period);
    if (match == null) {
      return period;
    }
    final month = DateTime(int.parse(match[1]!), int.parse(match[2]!));
    return DateFormat.yMMMM(intlLocale).format(month);
  }

  /// [ratio] as a percentage with at most one decimal place — `33.3%` under
  /// `en-US` — the way the site writes a rate.
  String formatRatio(double ratio) => (NumberFormat.percentPattern(
    intlLocale,
  )..maximumFractionDigits = 1).format(ratio);

  /// A share in basis points (10000 is all of it), with at most two decimal
  /// places — `12.5%` under `en-US` — as the console's statement shows it.
  String formatShareBps(int bps) => (NumberFormat.percentPattern(
    intlLocale,
  )..maximumFractionDigits = 2).format(bps / 10000);

  /// One weekday, given as the number Postgres `EXTRACT(DOW)` uses: 0 is
  /// Sunday and 6 is Saturday.
  ///
  /// The name comes from `intl` rather than from the message catalog, for the
  /// reason the month names in [formatDateTime] do — a weekday is calendar
  /// data every locale already carries. There is no instant behind a weekday,
  /// so the number is resolved against a reference Sunday purely to reach a
  /// formatter.
  String formatWeekday(int weekday) {
    if (weekday < 0 || weekday > 6) {
      return '$weekday';
    }
    // 2024-01-07 was a Sunday. Constructed in the local calendar, not as UTC,
    // so a zone west of Greenwich cannot pull the name back onto Saturday.
    return DateFormat.EEEE(intlLocale).format(DateTime(2024, 1, 7 + weekday));
  }

  /// The catalog copy for [status], which a screen shows as-is.
  String seriesStatusLabel(SeriesStatus status) {
    return switch (status) {
      SeriesStatus.ongoing => seriesStatusOngoing,
      SeriesStatus.completed => seriesStatusCompleted,
      SeriesStatus.hiatus => seriesStatusHiatus,
    };
  }

  /// The badge for a restricted [rating], or `null` when there is nothing to
  /// show: unspecified and all-ages carry no mark.
  String? seriesAgeRatingLabel(SeriesAgeRating? rating) {
    return switch (rating) {
      SeriesAgeRating.r15 => seriesAgeRatingR15,
      SeriesAgeRating.r18 => seriesAgeRatingR18,
      SeriesAgeRating.all || SeriesAgeRating.unknown || null => null,
    };
  }

  /// [values] read as one list in this locale — `Alice, Bob, and Carol` under
  /// `en-US`, `Alice、Bob、Carol` under `ja-JP`.
  ///
  /// `intl` carries no list formatter, so the four CLDR list patterns are
  /// catalog copy, applied here the way `Intl.ListFormat` applies them. That
  /// is what makes a list of names read on these screens the way the same
  /// names read on the site.
  String formatList(List<String> values) {
    if (values.length < 2) {
      return values.isEmpty ? '' : values.first;
    }
    if (values.length == 2) {
      return commonListTwo(first: values.first, rest: values.last);
    }
    var rest = commonListEnd(
      first: values[values.length - 2],
      rest: values.last,
    );
    for (var index = values.length - 3; index >= 1; index--) {
      rest = commonListMiddle(first: values[index], rest: rest);
    }
    return commonListStart(first: values.first, rest: rest);
  }

  /// [details] on one line, such as when a purchase was made and what it cost
  /// — `Rental · Paid ¥100`.
  ///
  /// The details are separate facts rather than items of one list, so the
  /// catalog's separator stands between them: [formatList] would read them out
  /// as a sentence, `Rental and Paid ¥100`.
  String formatDetails(List<String> details) =>
      details.join(commonDetailSeparator);
}
