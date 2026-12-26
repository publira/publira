import type { Locale } from "@publira/i18n";
import { formatPercent } from "@publira/utils";

/**
 * The share of member views that ended in a completion, as the console's
 * read-through report words it, or `null` when nothing was viewed: a rate over
 * no views is not zero, and the page shows a dash in its place.
 */
export const formatReadThroughRate = (
  completeCount: bigint,
  memberViewCount: bigint,
  locale: Locale
): string | null =>
  memberViewCount > 0n
    ? formatPercent(Number(completeCount) / Number(memberViewCount), { locale })
    : null;
