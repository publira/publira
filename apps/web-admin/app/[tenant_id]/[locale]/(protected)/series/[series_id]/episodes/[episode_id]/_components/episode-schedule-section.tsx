import { Message } from "#components/message";
import { TenantEditorOnly } from "#components/tenant-role-gate";
import { readTenantTimeZone } from "#lib/tenant-timezone";

import type { EditEpisodeSectionProps } from "../_lib/edit-episode-context";
import {
  loadEpisode,
  readReviewRequired,
  resolveEditEpisodeContext,
  toEpisodeTarget,
} from "../_lib/edit-episode-context";
import { submitEpisodeForReviewAction } from "../_lib/review-actions";
import { updateEpisodeScheduleAction } from "../_lib/schedule-actions";
import { EpisodeReviewSubmitForm } from "./episode-review-submit-form";
import { EpisodeScheduleForm } from "./episode-schedule-form";
import { EpisodeSectionError } from "./episode-section-error";

export const EpisodeScheduleSection = async ({
  params,
}: EditEpisodeSectionProps) => {
  const context = await resolveEditEpisodeContext(params);

  const [episodeResult, timeZone, reviewRequired] = await Promise.all([
    loadEpisode(context),
    readTenantTimeZone(context.tenantId),
    readReviewRequired(context),
  ]);

  if (!episodeResult.ok) {
    return (
      <EpisodeSectionError
        message={episodeResult.message}
        title={<Message message="admin.series.episodes.schedule_error" />}
      />
    );
  }

  const { episode } = episodeResult;

  // A scheduled episode a Tenant admin has not got in front of them: one sent
  // back, or one scheduled before the tenant required review.
  const awaitsSubmission =
    reviewRequired &&
    episode.status === "scheduled" &&
    (episode.reviewState === "" || episode.reviewState === "returned");

  return (
    <EpisodeScheduleForm
      action={updateEpisodeScheduleAction}
      key={`${context.episodeId}:schedule:${episode.scheduledAt}:${timeZone ?? ""}`}
      reviewRequired={reviewRequired}
      scheduledAt={episode.scheduledAt}
      target={toEpisodeTarget(context, episode.id)}
      timeZone={timeZone}
    >
      {awaitsSubmission ? (
        <TenantEditorOnly>
          <EpisodeReviewSubmitForm
            action={submitEpisodeForReviewAction}
            returned={episode.reviewState === "returned"}
            target={toEpisodeTarget(context, episode.id)}
          />
        </TenantEditorOnly>
      ) : null}
    </EpisodeScheduleForm>
  );
};
