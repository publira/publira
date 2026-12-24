export const EPISODE_REVIEW_STATES = [
  "approved",
  "in_review",
  "returned",
] as const;

/** Where an episode stands in review, as the console names it. */
export type EpisodeReviewStateValue = (typeof EPISODE_REVIEW_STATES)[number];

interface ReviewedEpisode {
  reviewState: "" | EpisodeReviewStateValue;
  status: string;
}

/**
 * The review state that decides whether an episode goes out: only a scheduled
 * episode waits on review, and only while the tenant requires it. A published
 * episode keeps the state its last round left, and a tenant that turned review
 * off publishes every scheduled episode at its time whatever its state says.
 */
export const scheduledEpisodeReviewState = (
  episode: ReviewedEpisode,
  reviewRequired: boolean
): EpisodeReviewStateValue | undefined => {
  if (!reviewRequired || episode.status !== "scheduled") {
    return;
  }

  return episode.reviewState || undefined;
};

/**
 * What a scheduled episode still waits on in review, for a screen that marks
 * only the episodes someone has to act on. An approved one goes out at its
 * time, so it is not marked.
 */
export const pendingEpisodeReviewState = (
  episode: ReviewedEpisode,
  reviewRequired: boolean
): "in_review" | "returned" | undefined => {
  const state = scheduledEpisodeReviewState(episode, reviewRequired);

  return state === "approved" ? undefined : state;
};
