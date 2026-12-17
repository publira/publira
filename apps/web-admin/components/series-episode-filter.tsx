"use client";

import { Button } from "@publira/ui-components/button";
import * as Combobox from "@publira/ui-components/combobox";
import { FormMessage } from "@publira/ui-components/form-message";
import {
  createContext,
  use,
  useCallback,
  useMemo,
  useRef,
  useState,
  useTransition,
} from "react";
import type { ReactNode } from "react";

import { useAdminLocale } from "#components/admin-locale-context";
import { useClientMessages } from "#components/client-message";
import { listEpisodeOptionsAction } from "#lib/access-ticket-actions";
import type { ListFilterOption } from "#lib/list-filter-target";

interface SeriesEpisodeFilterContextValue {
  episodeId: string;
  episodeItems: Combobox.Item[];
  episodesErrorMessage?: string;
  isEpisodePending: boolean;
  onEpisodeChange: (nextEpisodeId: string) => void;
  onRetryEpisodes: () => void;
  onSeriesChange: (nextSeriesId: string) => void;
  seriesId: string;
  seriesItems: Combobox.Item[];
  seriesNarrows: boolean;
}

const SeriesEpisodeFilterContext =
  createContext<SeriesEpisodeFilterContextValue | null>(null);

const useSeriesEpisodeFilter = () => {
  const context = use(SeriesEpisodeFilterContext);

  if (!context) {
    throw new Error(
      "SeriesEpisodeFilter slots must be rendered inside SeriesEpisodeFilter."
    );
  }

  return context;
};

/**
 * The series and the episode a list is narrowed to, picked from the series the
 * console has read and the episodes of the one picked. Both are submitted by
 * primary key, as `series` and `episode`, so the list's own address carries
 * the keys its request names them by.
 *
 * The parent keys it on the filter it shows, so an applied or reset filter
 * starts it again from the address.
 */
const SeriesEpisodeFilter = ({
  children,
  defaultEpisodeId,
  defaultEpisodes,
  defaultEpisodesErrorMessage,
  defaultSeriesId,
  series,
  seriesNarrows,
  tenantId,
}: {
  children: ReactNode;
  /** The episode the address names, when it is one of `defaultEpisodes`. */
  defaultEpisodeId: string;
  /** The episodes of the series the address names. */
  defaultEpisodes: readonly ListFilterOption[];
  defaultEpisodesErrorMessage?: string;
  /** The series the address names, when it is one of `series`. */
  defaultSeriesId: string;
  series: readonly ListFilterOption[];
  /**
   * Whether the series narrows the list by itself. Where it does not, it only
   * says whose episodes are offered, and it is submitted with the episode
   * alone, so the address never carries a filter the list does not apply.
   */
  seriesNarrows: boolean;
  tenantId: string;
}) => {
  const locale = useAdminLocale();
  const t = useClientMessages();
  const [isEpisodePending, startEpisodeTransition] = useTransition();
  const [seriesId, setSeriesId] = useState(defaultSeriesId);
  const [episodeId, setEpisodeId] = useState(defaultEpisodeId);
  const [episodes, setEpisodes] = useState(defaultEpisodes);

  const [episodesErrorMessage, setEpisodesErrorMessage] = useState(
    defaultEpisodesErrorMessage
  );

  const episodeRequestIdRef = useRef(0);

  const seriesItems = useMemo<Combobox.Item[]>(
    () => [
      { label: t("admin.list_filter.series_all"), value: "" },
      ...series.map((item) => ({
        label: t("admin.list_filter.option", {
          id: item.publicId,
          title: item.title,
        }),
        value: item.id,
      })),
    ],
    [series, t]
  );

  const episodeItems = useMemo<Combobox.Item[]>(
    () => [
      { label: t("admin.list_filter.episode_all"), value: "" },
      ...episodes.map((item) => ({
        label: t("admin.list_filter.option", {
          id: item.publicId,
          title: item.title,
        }),
        value: item.id,
      })),
    ],
    [episodes, t]
  );

  const loadEpisodesForSeries = useCallback(
    (nextSeriesId: string) => {
      const requestId = episodeRequestIdRef.current + 1;
      episodeRequestIdRef.current = requestId;

      startEpisodeTransition(async () => {
        const result = await listEpisodeOptionsAction(
          tenantId,
          nextSeriesId,
          locale
        );

        if (requestId !== episodeRequestIdRef.current) {
          return;
        }

        setEpisodes(result.episodes);
        setEpisodesErrorMessage(result.ok ? undefined : result.message);
      });
    },
    [locale, tenantId]
  );

  const value = useMemo<SeriesEpisodeFilterContextValue>(
    () => ({
      episodeId,
      episodeItems,
      episodesErrorMessage,
      isEpisodePending,
      seriesId,
      seriesItems,
      seriesNarrows,
      onEpisodeChange: setEpisodeId,
      onRetryEpisodes: () => {
        if (seriesId === "") {
          return;
        }

        setEpisodesErrorMessage(undefined);
        loadEpisodesForSeries(seriesId);
      },
      // Another series empties the episode, since an episode belongs to one
      // series, and its episodes are loaded afresh.
      onSeriesChange: (nextSeriesId) => {
        // Cancels a load still running for the series picked before.
        episodeRequestIdRef.current += 1;
        setSeriesId(nextSeriesId);
        setEpisodeId("");
        setEpisodes([]);
        setEpisodesErrorMessage(undefined);

        if (nextSeriesId !== "") {
          loadEpisodesForSeries(nextSeriesId);
        }
      },
    }),
    [
      episodeId,
      episodeItems,
      episodesErrorMessage,
      isEpisodePending,
      loadEpisodesForSeries,
      seriesId,
      seriesItems,
      seriesNarrows,
    ]
  );

  return (
    <SeriesEpisodeFilterContext value={value}>
      {children}
    </SeriesEpisodeFilterContext>
  );
};

/** The series picker, submitted as `series`; `children` are its parts. */
const SeriesEpisodeFilterSeriesCombobox = ({
  children,
}: {
  children: ReactNode;
}) => {
  const { episodeId, onSeriesChange, seriesId, seriesItems, seriesNarrows } =
    useSeriesEpisodeFilter();

  const submitted = seriesNarrows || episodeId !== "" ? seriesId : "";

  return (
    <>
      <Combobox.Root
        items={seriesItems}
        onValueChange={onSeriesChange}
        value={seriesId}
      >
        {children}
      </Combobox.Root>
      {submitted ? (
        <input name="series" type="hidden" value={submitted} />
      ) : null}
    </>
  );
};

/**
 * The episode picker, submitted as `episode`; `children` are its parts. It
 * opens once a series is picked and its episodes are in.
 */
const SeriesEpisodeFilterEpisodeCombobox = ({
  children,
}: {
  children: ReactNode;
}) => {
  const {
    episodeId,
    episodeItems,
    isEpisodePending,
    onEpisodeChange,
    seriesId,
  } = useSeriesEpisodeFilter();

  return (
    <>
      <Combobox.Root
        disabled={isEpisodePending || seriesId === ""}
        items={episodeItems}
        onValueChange={onEpisodeChange}
        value={episodeId}
      >
        {children}
      </Combobox.Root>
      {episodeId ? (
        <input name="episode" type="hidden" value={episodeId} />
      ) : null}
    </>
  );
};

/** The episode picker's text box, which says what it waits for. */
const SeriesEpisodeFilterEpisodeInput = () => {
  const t = useClientMessages();
  const { isEpisodePending, seriesId } = useSeriesEpisodeFilter();

  let placeholder = t("admin.list_filter.episode_placeholder");

  if (seriesId === "") {
    placeholder = t("admin.list_filter.episode_needs_series");
  } else if (isEpisodePending) {
    placeholder = t("admin.list_filter.episode_loading");
  }

  return <Combobox.Input placeholder={placeholder} />;
};

/** Why the episodes could not be loaded, and the retry; `children` are its wording. */
const SeriesEpisodeFilterEpisodeLoadError = ({
  children,
}: {
  children: ReactNode;
}) => {
  const { episodesErrorMessage, onRetryEpisodes } = useSeriesEpisodeFilter();

  return episodesErrorMessage ? (
    <>
      <FormMessage variant="destructive">{episodesErrorMessage}</FormMessage>
      <Button onClick={onRetryEpisodes} type="button" variant="outline">
        {children}
      </Button>
    </>
  ) : null;
};

export {
  SeriesEpisodeFilter as Root,
  SeriesEpisodeFilterEpisodeCombobox as EpisodeCombobox,
  SeriesEpisodeFilterEpisodeInput as EpisodeInput,
  SeriesEpisodeFilterEpisodeLoadError as EpisodeLoadError,
  SeriesEpisodeFilterSeriesCombobox as SeriesCombobox,
};
