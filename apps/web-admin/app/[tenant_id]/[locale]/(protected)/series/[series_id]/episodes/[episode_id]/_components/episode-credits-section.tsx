import { Message } from "#components/message";
import { isSignedInTenantEditorButNotAdmin } from "#lib/auth-session";
import { listAllCreators } from "#lib/creator";
import { listCreatorRoles } from "#lib/creator-roles";
import { listEpisodeCredits } from "#lib/episode";

import { replaceEpisodeCreditsAction } from "../_lib/credits-actions";
import type { EditEpisodeSectionProps } from "../_lib/edit-episode-context";
import {
  loadEpisode,
  resolveEditEpisodeContext,
  toEpisodeTarget,
} from "../_lib/edit-episode-context";
import { EpisodeCreatorCreditsForm } from "./episode-creator-credits-form";
import { EpisodeSectionError } from "./episode-section-error";

export const EpisodeCreditsSection = async ({
  params,
}: EditEpisodeSectionProps) => {
  const context = await resolveEditEpisodeContext(params);
  const { tenantId } = context;

  const [episodeResult, creatorsResult, creatorRolesResult, sharesLocked] =
    await Promise.all([
      loadEpisode(context),
      listAllCreators(),
      listCreatorRoles(),
      isSignedInTenantEditorButNotAdmin(tenantId),
    ]);

  if (!episodeResult.ok) {
    return (
      <EpisodeSectionError
        message={episodeResult.message}
        title={<Message message="admin.series.episodes.credits_error" />}
      />
    );
  }

  const creditsResult = await listEpisodeCredits({
    episodeId: episodeResult.episode.id,
  });

  if (!creditsResult.ok) {
    return (
      <EpisodeSectionError
        message={creditsResult.message}
        title={<Message message="admin.series.episodes.credits_error" />}
      />
    );
  }

  // The form keeps its rows as typed, so the saved credits are in the key: a
  // save starts it over from what the server stored, the source of each
  // credit included.
  return (
    <EpisodeCreatorCreditsForm
      action={replaceEpisodeCreditsAction}
      creatorRoles={creatorRolesResult.creatorRoles}
      creatorRolesErrorMessage={
        creatorRolesResult.ok ? undefined : creatorRolesResult.message
      }
      creators={creatorsResult.creators}
      creatorsErrorMessage={
        creatorsResult.ok ? undefined : creatorsResult.message
      }
      initialCredits={creditsResult.credits}
      key={`${context.episodeId}:credits:${creditsResult.credits
        .map(
          ({ creatorId, roleId, shareBps, source }) =>
            `${creatorId}/${roleId}/${shareBps}/${source}`
        )
        .join(",")}`}
      sharesLocked={sharesLocked}
      target={toEpisodeTarget(context, episodeResult.episode.id)}
    />
  );
};
