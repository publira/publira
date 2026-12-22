import { toIntlLocale } from "@publira/i18n";
import type { Locale } from "@publira/i18n";

const ratingFormatters = new Map<string, Intl.NumberFormat>();
const dayFormatters = new Map<string, Intl.NumberFormat>();

const formatterFor = (
  cache: Map<string, Intl.NumberFormat>,
  locale: Locale,
  options: Intl.NumberFormatOptions
): Intl.NumberFormat => {
  const intlLocale = toIntlLocale(locale);
  let formatter = cache.get(intlLocale);

  if (!formatter) {
    formatter = new Intl.NumberFormat(intlLocale, options);
    cache.set(intlLocale, formatter);
  }

  return formatter;
};

/** A rating on the 1-5 scale, to the one decimal the API rounds it to. */
export const formatRating = (value: number, locale: Locale): string =>
  formatterFor(ratingFormatters, locale, {
    maximumFractionDigits: 1,
    minimumFractionDigits: 1,
  }).format(value);

/** A span of days to one decimal, such as the median wait for a purchase. */
export const formatDays = (value: number, locale: Locale): string =>
  formatterFor(dayFormatters, locale, {
    maximumFractionDigits: 1,
    minimumFractionDigits: 1,
  }).format(value);
