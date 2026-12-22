/**
 * Locale-aware formatting of the numbers the message catalog cannot format.
 *
 * The catalog's functions are `:integer`, `:number`, `:offset`, and `:string`
 * (see `locales/README.md`), so a count inside a sentence is formatted by the
 * message. A count outside one is rendered here, and so is a percentage or a
 * price, which reaches a message already rendered as a string.
 */

import { toIntlLocale } from "@publira/i18n";
import type { Locale } from "@publira/i18n";

export interface FormatPercentOptions {
  /**
   * UI locale the value is worded in. Required for the same reason
   * `formatDateTime` requires one: the decimal separator and the position of
   * the percent sign differ per language.
   */
  locale: Locale;
  /** Digits after the decimal point. Default: 1. */
  fractionDigits?: number;
}

const percentFormatterCache = new Map<string, Intl.NumberFormat>();

const getPercentFormatter = (
  intlLocale: string,
  fractionDigits: number
): Intl.NumberFormat => {
  const key = `${intlLocale}\0${fractionDigits}`;
  const cached = percentFormatterCache.get(key);

  if (cached) {
    return cached;
  }

  const formatter = new Intl.NumberFormat(intlLocale, {
    maximumFractionDigits: fractionDigits,
    minimumFractionDigits: fractionDigits,
    style: "percent",
  });

  percentFormatterCache.set(key, formatter);

  return formatter;
};

/**
 * Format a ratio (`0.625`) as a percentage (`62.5%`).
 *
 * Takes the ratio rather than the two counts it came from: a caller holding a
 * zero denominator has to decide what to show instead of a rate, and that
 * decision is the screen's rather than the formatter's.
 */
export const formatPercent = (
  ratio: number,
  options: FormatPercentOptions
): string =>
  getPercentFormatter(
    toIntlLocale(options.locale),
    options.fractionDigits ?? 1
  ).format(ratio);

const basisPointsFormatterCache = new Map<string, Intl.NumberFormat>();

/** 10000 basis points are 100%. */
const BASIS_POINTS_PER_WHOLE = 10_000;

/**
 * Format a rate or a share the API stores in basis points (`3333`) as a
 * percentage (`33.33%`). The fraction digits are the ones the value has, up to
 * the two a basis point can carry, so `1000` is `10%`.
 */
export const formatBasisPoints = (
  bps: number,
  options: { locale: Locale }
): string => {
  const intlLocale = toIntlLocale(options.locale);
  let formatter = basisPointsFormatterCache.get(intlLocale);

  if (!formatter) {
    formatter = new Intl.NumberFormat(intlLocale, {
      maximumFractionDigits: 2,
      style: "percent",
    });
    basisPointsFormatterCache.set(intlLocale, formatter);
  }

  return formatter.format(bps / BASIS_POINTS_PER_WHOLE);
};

const countFormatterCache = new Map<string, Intl.NumberFormat>();

/**
 * Format a count that stands on its own, in a figure or a table cell, with its
 * digits grouped: `12345` is `12,345`. A count inside a sentence is formatted
 * by the message instead (`:integer`).
 */
export const formatCount = (
  count: bigint | number,
  options: { locale: Locale }
): string => {
  const intlLocale = toIntlLocale(options.locale);
  let formatter = countFormatterCache.get(intlLocale);

  if (!formatter) {
    formatter = new Intl.NumberFormat(intlLocale);
    countFormatterCache.set(intlLocale, formatter);
  }

  return formatter.format(count);
};

export interface FormatPriceOptions {
  /** ISO 4217 code of the currency the amount is in, as the API names it. */
  currency: string;
  /** UI locale the amount is worded in: the sign and the separators differ. */
  locale: Locale;
}

const priceFormatterCache = new Map<string, Intl.NumberFormat>();

const getPriceFormatter = (
  intlLocale: string,
  currency: string
): Intl.NumberFormat => {
  const key = `${intlLocale}\0${currency}`;
  const cached = priceFormatterCache.get(key);

  if (cached) {
    return cached;
  }

  const formatter = new Intl.NumberFormat(intlLocale, {
    currency,
    style: "currency",
  });

  priceFormatterCache.set(key, formatter);

  return formatter;
};

/**
 * How many digits of `currency` follow the decimal point, which is how many
 * places its minor unit — the unit every amount the API sends is an integer
 * of — sits below the currency itself: 0 for JPY, 2 for USD.
 */
export const currencyFractionDigits = (currency: string): number =>
  getPriceFormatter("en", currency).resolvedOptions().maximumFractionDigits ??
  0;

const currencyNamesCache = new Map<string, Intl.DisplayNames>();

/**
 * The name of `currency` in the UI locale, such as `US Dollar`, for a list an
 * operator chooses a currency from. A code the runtime has no name for is its
 * own name.
 */
export const currencyDisplayName = (
  currency: string,
  options: { locale: Locale }
): string => {
  const intlLocale = toIntlLocale(options.locale);
  let names = currencyNamesCache.get(intlLocale);

  if (!names) {
    names = new Intl.DisplayNames(intlLocale, {
      fallback: "code",
      type: "currency",
    });
    currencyNamesCache.set(intlLocale, names);
  }

  return names.of(currency) ?? currency;
};

let cachedCurrencies: readonly string[] | undefined;

/**
 * ISO 4217 codes of the currencies the runtime knows, sorted by code, for a
 * list an operator chooses one from. It is the option list rather than the
 * definition of a valid value: the Go server decides what it stores, and a
 * code listed here can still be refused there.
 *
 * Memoized, as `listSupportedTimeZones` is: the list changes only with the
 * runtime's ICU data.
 */
export const listSupportedCurrencies = (): readonly string[] => {
  cachedCurrencies ??= Intl.supportedValuesOf("currency").toSorted();

  return cachedCurrencies;
};

/**
 * An amount the API sends in the minor unit of `currency`, written in the
 * currency itself as a decimal: `499n` is `"4.99"` in USD and `500n` is
 * `"500"` in JPY. Exact at any size, where dividing through a float would
 * round an amount past 2^53; `Intl.NumberFormat` reads the string as exactly.
 */
export const toMajorUnitDecimal = (
  amount: bigint,
  currency: string
): Intl.StringNumericLiteral => {
  const digits = currencyFractionDigits(currency);
  const scale = 10n ** BigInt(digits);
  const magnitude = amount < 0n ? -amount : amount;
  const sign = amount < 0n ? "-" : "";
  const fraction = (magnitude % scale).toString().padStart(digits, "0");

  // SAFETY: both branches are an optional minus sign and decimal digits, with
  // at most one point between digits, which is what `${number}` admits.
  return (
    digits === 0
      ? `${sign}${magnitude}`
      : `${sign}${magnitude / scale}.${fraction}`
  ) as Intl.StringNumericLiteral;
};

/**
 * Format an amount the API sends — an integer in the minor unit of
 * `currency` — as that currency: `500` is `¥500` in JPY and `$5.00` in USD.
 * An `int64` amount arrives as `bigint` and an `int32` one as `number`, which
 * has to be an integer as well: `BigInt` refuses a fraction with a
 * `RangeError` rather than formatting part of a minor unit.
 */
export const formatPrice = (
  amount: bigint | number,
  options: FormatPriceOptions
): string =>
  getPriceFormatter(toIntlLocale(options.locale), options.currency).format(
    toMajorUnitDecimal(BigInt(amount), options.currency)
  );
