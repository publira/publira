import { toIntlLocale } from "@publira/i18n";
import type { Locale } from "@publira/i18n";

/**
 * Format a rating average with one decimal place. A whole average keeps its
 * zero (`4.0`), so that it reads as an average rather than as a count.
 */
export const formatRatingAverage = (
  average: number,
  options: { locale: Locale }
): string =>
  new Intl.NumberFormat(toIntlLocale(options.locale), {
    maximumFractionDigits: 1,
    minimumFractionDigits: 1,
  }).format(average);
