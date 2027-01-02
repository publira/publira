"use client";

import { ClientMessage, useClientMessages } from "#components/client-message";
import type { EpisodeCreditUnchangedReasonValue } from "#lib/episode";

import type {
  EpisodeCreditRangeOption,
  BulkEditEpisodeCreditsActionState,
} from "../episode-types";

/** Why the server left one episode alone, in the reader's language. */
const UnchangedReason = ({
  reason,
}: {
  reason: EpisodeCreditUnchangedReasonValue;
}) => {
  switch (reason) {
    case "already_credited": {
      return (
        <ClientMessage message="admin.series.episodes.credits.reason_already_credited" />
      );
    }

    case "not_credited": {
      return (
        <ClientMessage message="admin.series.episodes.credits.reason_not_credited" />
      );
    }

    case "credited_on_the_episode": {
      return (
        <ClientMessage message="admin.series.episodes.credits.reason_credited_on_the_episode" />
      );
    }

    default: {
      return (
        <ClientMessage message="admin.series.episodes.credits.reason_unspecified" />
      );
    }
  }
};

interface EpisodeCreditsRangeResultProps {
  episodes: readonly EpisodeCreditRangeOption[];
  result: Extract<BulkEditEpisodeCreditsActionState, { ok: true }>;
}

/**
 * What one bulk edit did: the episodes it wrote on, and the ones it left,
 * each with the reason the server gave. A skip is a guest or a deliberate
 * deviation, not an error, so it is listed rather than toasted away.
 */
export const EpisodeCreditsRangeResult = ({
  episodes,
  result,
}: EpisodeCreditsRangeResultProps) => {
  const t = useClientMessages();

  const titleById = new Map(
    episodes.map((episode) => [episode.id, episode.title])
  );

  const labelFor = (id: string): string => titleById.get(id) ?? id;

  return (
    <div className="grid gap-4">
      {result.changedEpisodeIds.length === 0 ? (
        <p className="text-sm text-foreground">
          {t("admin.series.episodes.credits.result_none_changed")}
        </p>
      ) : (
        <section className="grid gap-2">
          <h3 className="text-sm font-medium text-foreground">
            {t("admin.series.episodes.credits.result_changed", {
              count: result.changedEpisodeIds.length,
            })}
          </h3>
          <ul className="grid gap-1 text-sm text-foreground">
            {result.changedEpisodeIds.map((id) => (
              <li key={id}>{labelFor(id)}</li>
            ))}
          </ul>
          {result.reopenedEpisodeCount > 0 ? (
            <p className="text-sm text-foreground">
              {t("admin.series.episodes.credits.result_review_reopened", {
                count: result.reopenedEpisodeCount,
              })}
            </p>
          ) : null}
        </section>
      )}

      {result.unchangedEpisodes.length > 0 ? (
        <section className="grid gap-2">
          <h3 className="text-sm font-medium text-foreground">
            {t("admin.series.episodes.credits.result_unchanged", {
              count: result.unchangedEpisodes.length,
            })}
          </h3>
          <ul className="grid gap-1 text-sm text-foreground">
            {result.unchangedEpisodes.map((episode) => (
              <li key={episode.episodeId}>
                {labelFor(episode.episodeId)}
                {" — "}
                <UnchangedReason reason={episode.reason} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
};
