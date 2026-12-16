import * as Combobox from "@publira/ui-components/combobox";
import * as Field from "@publira/ui-components/field";
import { FormMessage } from "@publira/ui-components/form-message";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import * as SeriesEpisodeFilter from "#components/series-episode-filter";
import { getMessages } from "#lib/get-messages";
import type { SeriesEpisodeFilterTarget } from "#lib/list-filter-target";

interface SeriesEpisodeFilterFieldsProps {
  filter: SeriesEpisodeFilterTarget;
  /** Whether the series narrows the list by itself; see `SeriesEpisodeFilter.Root`. */
  seriesNarrows: boolean;
  tenantId: string;
}

/**
 * The series and episode fields of a list's filter form, starting from what
 * the list's address names.
 */
export const SeriesEpisodeFilterFields = async ({
  filter,
  seriesNarrows,
  tenantId,
}: SeriesEpisodeFilterFieldsProps) => {
  const t = await getMessages();
  const seriesId = filter.selectedSeries?.id ?? "";
  const episodeId = filter.selectedEpisode?.id ?? "";

  return (
    <SeriesEpisodeFilter.Root
      defaultEpisodeId={episodeId}
      defaultEpisodes={filter.episodes}
      defaultEpisodesErrorMessage={filter.episodesErrorMessage}
      defaultSeriesId={seriesId}
      key={`${seriesId}:${episodeId}`}
      series={filter.series}
      seriesNarrows={seriesNarrows}
      tenantId={tenantId}
    >
      <Field.Root>
        <Field.Label>
          <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
            <Message message="admin.list_filter.series" />
          </Suspense>
        </Field.Label>
        <Field.Content>
          {filter.seriesErrorMessage ? (
            <FormMessage variant="destructive">
              {filter.seriesErrorMessage}
            </FormMessage>
          ) : null}
          <SeriesEpisodeFilter.SeriesCombobox>
            <Combobox.Input
              placeholder={t("admin.list_filter.series_placeholder")}
            />
            <Combobox.Popup>
              <Combobox.Empty>
                <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
                  <Message message="admin.list_filter.series_empty" />
                </Suspense>
              </Combobox.Empty>
              <Combobox.Items />
            </Combobox.Popup>
          </SeriesEpisodeFilter.SeriesCombobox>
        </Field.Content>
      </Field.Root>

      <Field.Root>
        <Field.Label>
          <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
            <Message message="admin.list_filter.episode" />
          </Suspense>
        </Field.Label>
        <Field.Content>
          <SeriesEpisodeFilter.EpisodeCombobox>
            <SeriesEpisodeFilter.EpisodeInput />
            <Combobox.Popup>
              <Combobox.Empty>
                <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
                  <Message message="admin.list_filter.episode_empty" />
                </Suspense>
              </Combobox.Empty>
              <Combobox.Items />
            </Combobox.Popup>
          </SeriesEpisodeFilter.EpisodeCombobox>
          <SeriesEpisodeFilter.EpisodeLoadError>
            <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
              <Message message="admin.common.retry" />
            </Suspense>
          </SeriesEpisodeFilter.EpisodeLoadError>
        </Field.Content>
      </Field.Root>
    </SeriesEpisodeFilter.Root>
  );
};
