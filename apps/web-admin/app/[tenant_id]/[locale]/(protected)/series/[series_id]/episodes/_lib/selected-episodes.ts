/**
 * The checked episodes, in the list's reading order.
 *
 * The list is already in display order (`order_index`). A later reorder
 * would make a span of indexes name a different set than the boxes that
 * were checked, so the RPC is given public ids, and this walk is what
 * puts them back into reading order.
 */
export const episodesSelectedInReadingOrder = <T extends { id: string }>(
  episodes: readonly T[],
  selectedIds: readonly string[]
): T[] => {
  const selected = new Set(selectedIds);

  return episodes.filter((episode) => selected.has(episode.id));
};

export type SelectedEpisodesInSeries<T> =
  | { ok: true; episodes: T[] }
  | { ok: false; reason: "empty" | "changed" };

/**
 * The checked episodes a bulk action on the series episode list writes to,
 * resolved against the series' current episodes in reading order.
 *
 * A checked episode that has left the series since the list was rendered
 * refuses the whole selection rather than being dropped, as the API refuses
 * one: the staff member confirmed the episodes they checked, not whichever
 * of them remain, and a count of the rest would not match what they saw.
 */
export const selectedEpisodesInSeries = <T extends { id: string }>(
  episodes: readonly T[],
  selectedIds: readonly string[]
): SelectedEpisodesInSeries<T> => {
  const checkedIds = new Set(selectedIds);

  if (checkedIds.size === 0) {
    return { ok: false, reason: "empty" };
  }

  const selected = episodesSelectedInReadingOrder(episodes, [...checkedIds]);

  if (selected.length < checkedIds.size) {
    return { ok: false, reason: "changed" };
  }

  return { episodes: selected, ok: true };
};
