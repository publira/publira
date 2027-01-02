import { Message } from "#components/message";
import { getEpisodeViewer, isPublicEpisodeBody } from "#lib/catalog";
import type { EpisodeAccessState } from "#lib/catalog";
import { getLocale } from "#lib/locale";
import { getMySeriesPurchaseState } from "#lib/series-purchases";
import { resolveAccessToken } from "#lib/session";

interface EpisodeReadingPeriodProps {
  /** The anonymous read's answer. */
  access: EpisodeAccessState;
  checkoutSessionId: string;
  episodeId: string;
  episodePublicId: string;
  price: number;
  /** How long a purchase opens the episode, in hours. 0 is for good. */
  readingPeriodHours: number;
  seriesId: string;
  seriesPublicId: string;
  tenantId: string;
}

/**
 * Whether the terms of a purchase belong beside what the page already says of
 * the reader's access. A read that failed answers no: terms left out mislead
 * nobody, and terms beside an access they contradict do.
 */
const purchaseTermsApply = async ({
  access,
  checkoutSessionId,
  episodeId,
  episodePublicId,
  seriesId,
  seriesPublicId,
  tenantId,
}: EpisodeReadingPeriodProps): Promise<boolean> => {
  const [locale, accessToken] = await Promise.all([
    getLocale(),
    resolveAccessToken(),
  ]);

  if (!accessToken) {
    return true;
  }

  // A body free to everyone is answered as free to its owner too, so only the
  // purchases tell them apart.
  if (!isPublicEpisodeBody(access)) {
    const viewer = await getEpisodeViewer(
      tenantId,
      seriesPublicId,
      episodePublicId,
      accessToken,
      locale,
      checkoutSessionId
    );

    if (!viewer.ok || !viewer.value) {
      return false;
    }

    const { entitlementEndsAt, entitlementSource } = viewer.value;

    // The checkout refuses an episode's own author.
    if (entitlementSource === "creator") {
      return false;
    }

    if (
      entitlementSource !== "purchase" &&
      entitlementSource !== "access_ticket"
    ) {
      return true;
    }

    // The page says "Readable with no expiry" here, which the terms would
    // repeat or contradict. That is so for a renter as well, whose subscription
    // or staff role is what has no end.
    if (!entitlementEndsAt) {
      return false;
    }

    if (entitlementSource === "access_ticket") {
      return true;
    }
  }

  // A rental and a permanent copy with a reading period are both a purchase
  // that ends, and only the first leaves the reader something to buy.
  const purchases = await getMySeriesPurchaseState(tenantId, seriesId, locale);

  return purchases.ok && !purchases.ownedEpisodeIds.has(episodeId);
};

/**
 * How long buying the episode would keep it open, for a reader it can be sold
 * to. What the reader already holds is `EpisodeAccessReason`'s to say.
 */
export const EpisodeReadingPeriod = async (
  props: EpisodeReadingPeriodProps
) => {
  const { price, readingPeriodHours } = props;

  if (price <= 0 || !(await purchaseTermsApply(props))) {
    return null;
  }

  return (
    <span className="tabular-nums">
      {readingPeriodHours > 0 ? (
        <Message
          message="storefront.episode.reading_period_hours"
          values={{ hours: readingPeriodHours }}
        />
      ) : (
        <Message message="storefront.episode.reading_period_unlimited" />
      )}
    </span>
  );
};
