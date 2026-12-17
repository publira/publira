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
 * The identifiers a list request names a filter value by.
 *
 * A primary key goes with the `public_id` of the entity it was found as, or
 * with `publicId` when the caller knows it some other way. A `public_id` goes
 * alone, as the console that wrote the address sent it: the server keys a page
 * token by the field the request named the filter with, so the page token the
 * same address carries keeps paging the list it was issued for.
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
    return { id: "", publicId: value };
  }

  return { id: value, publicId: entity?.publicId || publicId };
};

/**
 * Reads one page of a list narrowed to an entity named by key and `public_id`,
 * and reads it again naming the entity by its `public_id` alone when the
 * server refuses the page token. A page link the previous console wrote
 * carries a token issued for a request that named the entity that way, and
 * the server keeps paging the list a token was issued for.
 */
export const readListPageByIssuedIdentity = async <
  R extends { ok: boolean; rejectedToken?: boolean },
>(
  identifiers: ListFilterIdentifiers,
  read: (identifiers: ListFilterIdentifiers) => Promise<R>
): Promise<R> => {
  const result = await read(identifiers);

  if (
    result.ok ||
    !result.rejectedToken ||
    !identifiers.id ||
    !identifiers.publicId
  ) {
    return result;
  }

  return read({ id: "", publicId: identifiers.publicId });
};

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
