import { toIntlLocale } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import type { SearchParamValue } from "@publira/utils/search-params";
import { searchParamEnum } from "@publira/utils/search-params";
import { z } from "zod";

export type SortOrder = "asc" | "desc";

export interface SortState<C extends string> {
  column: C;
  order: SortOrder;
}

/**
 * The columns a table sorts by, each with the order a first click on it sorts
 * in: a figure highest first, since that is what a reader looks for in a
 * report, and a date, a page, or a title in its natural order. A table that
 * shows some of a screen's columns names those alone.
 */
export type SortColumns<C extends string> = Readonly<
  Partial<Record<C, SortOrder>>
>;

const firstOrder = <C extends string>(
  columns: SortColumns<C>,
  column: C
): SortOrder => columns[column] ?? "asc";

/**
 * `sort` and `order` from the URL. A column the table does not have falls back
 * to `fallback`, and a missing or unknown order to the column's first order, so
 * a hand-edited URL still renders the table.
 */
export const parseSortSearchParams = <C extends string>(
  input: { order?: SearchParamValue; sort?: SearchParamValue },
  columns: SortColumns<C>,
  fallback: C
): SortState<C> => {
  const parsed = z
    .object({
      order: searchParamEnum<SortOrder, "">(["asc", "desc"], { fallback: "" }),
      // SAFETY: `columns` is a `SortColumns<C>`, so every key it has is a `C`.
      sort: searchParamEnum<C, C>(Object.keys(columns) as C[], { fallback }),
    })
    .parse(input);

  return {
    column: parsed.sort,
    order: parsed.order || firstOrder(columns, parsed.sort),
  };
};

/**
 * The sort a click on `column`'s heading leads to: the other order of the
 * column already sorted by, or the first order of another column.
 */
export const nextSort = <C extends string>(
  current: SortState<C>,
  column: C,
  columns: SortColumns<C>
): SortState<C> => {
  if (current.column !== column) {
    return { column, order: firstOrder(columns, column) };
  }

  return { column, order: current.order === "asc" ? "desc" : "asc" };
};

export interface SortSearchParams<C extends string> {
  order: SortOrder;
  sort: C;
}

/** The query parameters that name `state`. */
export const sortSearchParams = <C extends string>(
  state: SortState<C>
): SortSearchParams<C> => ({
  order: state.order,
  sort: state.column,
});

/**
 * A cell's value: a title, or a figure — an `int64` count or amount as
 * `bigint`, a rating or a rate as `number` — or `null` for a cell that has
 * none.
 */
export type SortValue = bigint | null | number | string;

/** Whether a cell holds a figure rather than a title. */
const isFigure = (value: bigint | number | string): value is bigint | number =>
  typeof value !== "string";

/** The order of two figures, exact for a `bigint` past 2^53. */
const compareFigures = (a: bigint | number, b: bigint | number): number => {
  if (a < b) {
    return -1;
  }

  return a > b ? 1 : 0;
};

/**
 * `rows` ordered by `state`. Titles are compared the way `locale` orders words
 * and figures as numbers. A row without a value comes last in either order,
 * since it is neither the lowest nor the highest. The sort is stable, so rows
 * that tie keep the order the API answered them in.
 */
export const sortRows = <T, C extends string>(
  rows: readonly T[],
  state: SortState<C>,
  value: (row: T, column: C) => SortValue,
  locale: Locale
): T[] => {
  const collator = new Intl.Collator(toIntlLocale(locale), {
    numeric: true,
  });

  const direction = state.order === "asc" ? 1 : -1;

  return rows.toSorted((left, right) => {
    const a = value(left, state.column);
    const b = value(right, state.column);

    if (a === null || b === null) {
      return Number(a === null) - Number(b === null);
    }

    const compared =
      isFigure(a) && isFigure(b)
        ? compareFigures(a, b)
        : collator.compare(String(a), String(b));

    return compared * direction;
  });
};
