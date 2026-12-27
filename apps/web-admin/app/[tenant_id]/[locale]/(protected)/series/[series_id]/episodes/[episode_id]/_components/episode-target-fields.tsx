import type { EpisodeTarget } from "../episode-edit-types";

/**
 * The hidden fields the Actions in `../_lib/actions.ts` read the episode to
 * change from.
 */
export const EpisodeTargetFields = ({ target }: { target: EpisodeTarget }) => (
  <>
    <input name="tenant_id" type="hidden" value={target.tenantId} />
    <input
      name="series_public_id"
      type="hidden"
      value={target.seriesPublicId}
    />
    <input name="episode_id" type="hidden" value={target.episodeId} />
    <input
      name="episode_public_id"
      type="hidden"
      value={target.episodePublicId}
    />
  </>
);
