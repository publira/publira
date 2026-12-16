import type { Locale } from "@publira/i18n";
import { z } from "zod";

import { listAllEpisodes } from "./episode";
import { getReader, listReaders } from "./reader";
import type { ReaderOption } from "./reader-options";
import { listAllSeries } from "./series";

/**
 * An entity a list filter names, by both of its identifiers.
 *
 * A list request names the entity by `id`. While the previous release's
 * server may answer, it carries `publicId` beside it: that server reads only
 * the twin, and a filter it ignores answers the whole list.
 */
export interface ListFilterIdentifiers {
  id: string;
  publicId: string;
}

/** A series or an episode a filter picker offers. */
export interface ListFilterOption {
  id: string;
  publicId: string;
  title: string;
}

const noFilter: ListFilterIdentifiers = { id: "", publicId: "" };

/**
 * Whether a filter value from the query string is a primary key. The console
 * writes primary keys into its own addresses; a `public_id` is what a link or
 * a bookmark made before it did carries, and it still opens the list it named.
 */
export const isPrimaryKey = (value: string): boolean =>
  z.guid().safeParse(value).success;

/**
 * The identifiers a filter value names: both of the entity's when it was
 * found, and otherwise the value alone, under the identifier its shape says it
 * is, so the list still narrows to it.
 */
export const listFilterIdentifiers = (
  value: string,
  entity: ListFilterIdentifiers | undefined
): ListFilterIdentifiers => {
  if (entity) {
    return { id: entity.id, publicId: entity.publicId };
  }

  if (!value) {
    return noFilter;
  }

  return isPrimaryKey(value)
    ? { id: value, publicId: "" }
    : { id: "", publicId: value };
};

/** The option a filter value names, by either of its identifiers. */
const findOption = <T extends ListFilterIdentifiers>(
  options: readonly T[],
  value: string
): T | undefined =>
  value
    ? options.find((option) => option.id === value || option.publicId === value)
    : undefined;

/** What a series and episode filter shows, and what its list request sends. */
export interface SeriesEpisodeFilterTarget {
  /** The episodes of {@link selectedSeries}, which the episode picker offers. */
  episodes: ListFilterOption[];
  /** Why the episodes of the series could not be read. */
  episodesErrorMessage?: string;
  /** The episode the list is narrowed to, as its request names it. */
  episodeFilter: ListFilterIdentifiers;
  selectedEpisode?: ListFilterOption;
  selectedSeries?: ListFilterOption;
  /** Every series of the tenant, which the series picker offers. */
  series: ListFilterOption[];
  /** The series the list is narrowed to, as its request names it. */
  seriesFilter: ListFilterIdentifiers;
  /** Why the series could not be read. */
  seriesErrorMessage?: string;
}

const toOption = (item: ListFilterOption): ListFilterOption => ({
  id: item.id,
  publicId: item.publicId,
  title: item.title,
});

/**
 * Reads back the series and the episode a list's query string names, for the
 * pickers that show them and for the request that filters by them.
 *
 * An episode is found among its series' episodes, so the console's own links
 * carry the series beside the episode. An episode named without its series
 * still narrows the list by the value the address carries.
 */
export const resolveSeriesEpisodeFilter = async ({
  episode,
  series,
}: {
  episode: string;
  series: string;
}): Promise<SeriesEpisodeFilterTarget> => {
  const seriesResult = await listAllSeries();
  const seriesOptions = seriesResult.series.map(toOption);
  const selectedSeries = findOption(seriesOptions, series);

  const episodesResult = selectedSeries
    ? await listAllEpisodes({ seriesId: selectedSeries.id })
    : undefined;

  const episodes = episodesResult?.episodes.map(toOption) ?? [];
  const selectedEpisode = findOption(episodes, episode);

  return {
    episodeFilter: listFilterIdentifiers(episode, selectedEpisode),
    episodesErrorMessage:
      episodesResult && !episodesResult.ok ? episodesResult.message : undefined,
    series: seriesOptions,
    seriesErrorMessage: seriesResult.ok ? undefined : seriesResult.message,
    seriesFilter: listFilterIdentifiers(series, selectedSeries),
    episodes,
    selectedEpisode,
    selectedSeries,
  };
};

/** What a reader filter shows, and what its list request sends. */
export interface ReaderFilterTarget {
  /** The reader the list is narrowed to, as its request names it. */
  filter: ListFilterIdentifiers;
  selectedReader?: ReaderOption;
}

/**
 * Reads back the reader a list's query string names: by primary key through
 * ListReaders, and by the `public_id` an older link carries through GetReader.
 * A reader that cannot be read back still narrows the list by the value the
 * address carries.
 */
export const resolveReaderFilter = async (
  tenantId: string,
  locale: Locale,
  value: string
): Promise<ReaderFilterTarget> => {
  if (!value) {
    return { filter: noFilter };
  }

  let reader: (ReaderOption & { publicId: string }) | undefined;

  if (isPrimaryKey(value)) {
    const result = await listReaders(tenantId, locale, {
      limit: 1,
      readerIds: [value],
    });

    // A server that does not know the filter answers every reader, so only
    // the one the key names is taken.
    reader = result.readers.find((item) => item.id === value);
  } else {
    const result = await getReader(tenantId, locale, value);

    reader = result.ok ? result.reader : undefined;
  }

  return {
    filter: listFilterIdentifiers(value, reader),
    selectedReader: reader
      ? { email: reader.email, id: reader.id, name: reader.name }
      : undefined,
  };
};
