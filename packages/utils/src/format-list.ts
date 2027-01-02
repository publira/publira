import { toIntlLocale } from "@publira/i18n";
import type { Locale } from "@publira/i18n";

export interface FormatListOptions {
  /** UI locale the list is worded in. */
  locale: Locale;
}

const listFormatterCache = new Map<string, Intl.ListFormat>();

const getListFormatter = (intlLocale: string): Intl.ListFormat => {
  const cached = listFormatterCache.get(intlLocale);

  if (cached) {
    return cached;
  }

  const formatter = new Intl.ListFormat(intlLocale);
  listFormatterCache.set(intlLocale, formatter);

  return formatter;
};

/** Format a list of display strings using the UI locale's conventions. */
export const formatList = (
  values: Iterable<string>,
  options: FormatListOptions
): string => getListFormatter(toIntlLocale(options.locale)).format(values);

/**
 * One piece of a list {@link formatListToParts} worded: an element with its
 * position in the values, or the text the locale puts between two of them.
 */
export type ListPart =
  | { index: number; type: "element"; value: string }
  | { type: "literal"; value: string };

/**
 * {@link formatList} in pieces, for a list whose elements are drawn as
 * something other than text, such as links.
 */
export const formatListToParts = (
  values: Iterable<string>,
  options: FormatListOptions
): ListPart[] => {
  const parts: ListPart[] = [];
  let index = 0;

  for (const { type, value } of getListFormatter(
    toIntlLocale(options.locale)
  ).formatToParts(values)) {
    if (type === "literal") {
      parts.push({ type, value });
      continue;
    }

    parts.push({ index, type, value });
    index += 1;
  }

  return parts;
};
