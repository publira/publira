import type { Locale } from "@publira/i18n";
import { z } from "zod";

import { listAllEpisodes } from "./episode";
import { getReader, listReaders } from "./reader";
import type { ReaderOption } from "./reader-options";
import { listAllSeries } from "./series";

/**
 * An entity a list filter names, by both of its identifiers. A list request
 * names it by {@link listFilterKey}.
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
 * The identifiers a list request names a filter value by.
 *
 * A primary key goes with the `public_id` of the entity it was found as, or
 * with `publicId` when the caller knows it some other way. A `public_id`, which
 * an address the console wrote before it named entities by key carries, goes
 * with the key of the entity it was found as.
 */
export const listFilterIdentifiers = (
  value: string,
  entity: ListFilterIdentifiers | undefined,
  publicId = ""
): ListFilterIdentifiers => {
  if (!value) {
    return noFilter;
  }

  if (!isPrimaryKey(value)) {
    return { id: entity?.id ?? "", publicId: value };
  }

  return { id: value, publicId: entity?.publicId || publicId };
};

/**
 * The key a list request names a filter by. A filter the console found no key
 * for goes as the `public_id` it has, which the API refuses, rather than as no
 * filter, which would answer the whole list.
 */
export const listFilterKey = ({
  id,
  publicId,
}: ListFilterIdentifiers): string => id || publicId;

/** The option a filter value names, by either of its identifiers. */
export const findOption = <T extends ListFilterIdentifiers>(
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

const readerByKey = async (
  tenantId: string,
  locale: Locale,
  readerId: string
) => {
  const result = await listReaders(tenantId, locale, {
    limit: 1,
    readerIds: [readerId],
  });

  // A server that does not know the filter answers every reader, so only the
  // one the key names is taken.
  return result.readers.find((item) => item.id === readerId);
};

const readerByPublicId = async (
  tenantId: string,
  locale: Locale,
  publicId: string
) => {
  const result = await getReader(tenantId, locale, publicId);

  return result.ok ? result.reader : undefined;
};

/**
 * Reads back the reader a list's query string names: by primary key through
 * ListReaders, and by the `public_id` an older link carries through GetReader.
 *
 * `publicId` is the twin the reader picker writes beside the key. The previous
 * release's server knows neither the key filter nor a read by key, so the twin
 * is what both narrows its list and reads the reader back. A reader that
 * cannot be read back still narrows the list by what the address carries.
 */
export const resolveReaderFilter = async (
  tenantId: string,
  locale: Locale,
  value: string,
  publicId = ""
): Promise<ReaderFilterTarget> => {
  if (!value) {
    return { filter: noFilter };
  }

  const byKey = isPrimaryKey(value)
    ? await readerByKey(tenantId, locale, value)
    : undefined;

  const lookup = isPrimaryKey(value) ? publicId : value;

  const reader =
    byKey ??
    (lookup ? await readerByPublicId(tenantId, locale, lookup) : undefined);

  // A twin that reads back another reader than the key names is not its twin.
  const found = reader && (!isPrimaryKey(value) || reader.id === value);

  return {
    filter: listFilterIdentifiers(value, found ? reader : undefined, publicId),
    selectedReader: found
      ? {
          email: reader.email,
          id: reader.id,
          name: reader.name,
          publicId: reader.publicId,
        }
      : undefined,
  };
};
