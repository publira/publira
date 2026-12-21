import type { Locale } from "@publira/i18n";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";
import type { ReactNode } from "react";

import * as AgeRatingGate from "#components/age-rating-gate";
import { Message } from "#components/message";
import type { RestrictedAgeRating } from "#lib/age-rating";
import type {
  EpisodeAccessState,
  EpisodeDetail,
  EpisodeImageItem,
  EpisodeSeriesSummary,
} from "#lib/catalog";
import { ageRatingLeftToConfirm } from "#lib/reader-age";

import { getReaderAgeRestriction } from "../_lib/reader-age-restriction";
import { EpisodeAgeGate } from "./episode-age-gate";
import { EpisodeGateFrame } from "./episode-gate-frame";

/** The rating interstitial, whose way out leads back to the series. */
const EpisodeAgeRatingConfirmation = ({
  rating,
  series,
}: {
  rating: RestrictedAgeRating;
  series: EpisodeSeriesSummary;
}) => (
  <AgeRatingGate.Root rating={rating}>
    <AgeRatingGate.Heading>
      <AgeRatingGate.Title>
        <Suspense fallback={<SkeletonLine className="mx-auto h-5 w-56" />}>
          {rating === "r15" && (
            <Message
              message="storefront.series.age_gate.r15_title"
              values={{ title: series.title }}
            />
          )}
          {rating === "r18" && (
            <Message
              message="storefront.series.age_gate.r18_title"
              values={{ title: series.title }}
            />
          )}
          {rating === "unknown" && (
            <Message
              message="storefront.series.age_gate.unknown_title"
              values={{ title: series.title }}
            />
          )}
        </Suspense>
      </AgeRatingGate.Title>
      <AgeRatingGate.Description />
    </AgeRatingGate.Heading>
    <AgeRatingGate.Actions>
      <AgeRatingGate.Confirm />
      <Suspense fallback={<SkeletonButton className="w-36" />}>
        <AgeRatingGate.Back href={`/series/${series.publicId}`}>
          <Message message="storefront.episode.to_series_detail" />
        </AgeRatingGate.Back>
      </Suspense>
    </AgeRatingGate.Actions>
  </AgeRatingGate.Root>
);

/**
 * Both age gates in front of the episode page, in the order a reader should
 * meet them. The tenant's rule comes first: a reader it stops would otherwise
 * declare an age that opens nothing. The rating confirmation then stands in
 * front of every other reader, and in front of the whole page, not only the
 * body. Either gate is rendered in place of `children`, which the server
 * renders only for a reader who passes both.
 */
export const EpisodeRatingGate = async ({
  access,
  checkoutSessionId,
  children,
  episodePublicId,
  freeUntil,
  locale,
  previewImages,
  readingDirection,
  series,
  tenantId,
  timeZone,
}: {
  /** The anonymous read's answer, which is the same for every reader. */
  access: EpisodeAccessState;
  checkoutSessionId: string;
  /** The page, rendered only once neither gate stands in front of it. */
  children: ReactNode;
  episodePublicId: string;
  /** RFC3339 end of the free reading period open on the episode, if any. */
  freeUntil?: string;
  locale: Locale;
  /** The blurred opening pages the tenant's rule is drawn over. */
  previewImages: EpisodeImageItem[];
  readingDirection: EpisodeDetail["readingDirection"];
  series: EpisodeSeriesSummary;
  tenantId: string;
  /** The tenant's time zone, which the end of a free period is written in. */
  timeZone: string;
}) => {
  // The anonymous read answers `age_restricted` for everyone on a covered
  // series, so only this reader's own read may skip the confirmation.
  const ageRestriction =
    access === "age_restricted"
      ? await getReaderAgeRestriction({
          checkoutSessionId,
          episodePublicId,
          locale,
          tenantId,
          seriesPublicId: series.publicId,
        })
      : undefined;

  if (ageRestriction) {
    return (
      <EpisodeGateFrame
        previewImages={previewImages}
        readingDirection={readingDirection}
      >
        <EpisodeAgeGate
          episodePublicId={episodePublicId}
          freeUntil={freeUntil}
          hasBirthDate={ageRestriction.hasBirthDate}
          locale={locale}
          seriesPublicId={series.publicId}
          signedIn={ageRestriction.signedIn}
          timeZone={timeZone}
        />
      </EpisodeGateFrame>
    );
  }

  const ageGate = await ageRatingLeftToConfirm(tenantId, series.ageRating);

  if (ageGate) {
    return <EpisodeAgeRatingConfirmation rating={ageGate} series={series} />;
  }

  return children;
};
