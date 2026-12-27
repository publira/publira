import { Message } from "#components/message";
import { TenantAdminOnly } from "#components/tenant-role-gate";
import { redirectToLoginIfSessionRejected } from "#lib/auth-session";
import { listEpisodeReviews } from "#lib/episode-review";
import { getTenantDisplayTimeZone } from "#lib/tenant-timezone";

import type { EditEpisodeSectionProps } from "../_lib/edit-episode-context";
import {
  loadEpisode,
  readReviewRequired,
  resolveEditEpisodeContext,
  toEpisodeTarget,
} from "../_lib/edit-episode-context";
import { decideEpisodeReviewAction } from "../_lib/review-actions";
import { EpisodeReviewDecisionForm } from "./episode-review-decision-form";
import { EpisodeReviewSection } from "./episode-review-section";
import { EpisodeSectionError } from "./episode-section-error";

/**
 * The episode's review, while the tenant requires one: nothing at all while
 * it does not, so a tenant that never turned review on sees the screen it
 * always had.
 */
export const EpisodeReviewSectionData = async ({
  params,
}: EditEpisodeSectionProps) => {
  const context = await resolveEditEpisodeContext(params);

  const [episodeResult, timeZone, reviewRequired] = await Promise.all([
    loadEpisode(context),
    getTenantDisplayTimeZone(context.tenantId),
    readReviewRequired(context),
  ]);

  if (!reviewRequired) {
    return null;
  }

  if (!episodeResult.ok) {
    return (
      <EpisodeSectionError
        message={episodeResult.message}
        title={<Message message="admin.series.episodes.review.error" />}
      />
    );
  }

  const { episode } = episodeResult;

  const reviewsResult = await listEpisodeReviews(
    { episodeId: episode.id, tenantId: context.tenantId },
    context.locale
  );

  await redirectToLoginIfSessionRejected(reviewsResult);

  if (!reviewsResult.ok) {
    return (
      <EpisodeSectionError
        message={reviewsResult.message}
        title={<Message message="admin.series.episodes.review.error" />}
      />
    );
  }

  return (
    <EpisodeReviewSection
      locale={context.locale}
      rounds={reviewsResult.rounds}
      state={episode.reviewState}
      timeZone={timeZone}
    >
      {episode.status === "scheduled" && episode.reviewState === "in_review" ? (
        <TenantAdminOnly>
          <EpisodeReviewDecisionForm
            action={decideEpisodeReviewAction}
            target={toEpisodeTarget(context, episode.id)}
          />
        </TenantAdminOnly>
      ) : null}
    </EpisodeReviewSection>
  );
};
