import type { Locale } from "@publira/i18n";
import * as SectionError from "@publira/ui-components/section-error";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { Message } from "#components/message";
import { ReturnNoticeCleaner } from "#components/return-notice-cleaner";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import type { EpisodeItem, VolumeItem } from "#lib/catalog";
import { getMySeriesPurchaseState } from "#lib/series-purchases";

import { parseSeriesCheckoutSearchParams } from "../_lib/checkout-search-params";
import type { SeriesCheckoutSearchParams } from "../_lib/checkout-search-params";
import { ownsVolume } from "../_lib/volume-ownership";

interface SeriesCheckout {
  episodes: EpisodeItem[];
  locale: Locale;
  seriesId: string;
  tenantId: string;
  /** The public id of the volume paid for, empty for the rest of the series. */
  volumePublicId: string;
  volumes: VolumeItem[];
}

/**
 * Whether what the reader paid for is theirs now. The rest of the series is
 * once they own every episode the site's checkout of it could sell. That the
 * API quotes no remainder does not say so: it quotes none either where the
 * discount leaves nothing to charge, or where more is left than one checkout
 * lists.
 */
const ownsPurchase = (
  {
    episodes,
    volumePublicId,
    volumes,
  }: Pick<SeriesCheckout, "episodes" | "volumePublicId" | "volumes">,
  ownedEpisodeIds: ReadonlySet<string>
): boolean => {
  if (!volumePublicId) {
    const sold = episodes.filter(
      ({ price, purchaseSurface }) => price > 0 && purchaseSurface !== "app"
    );

    return sold.length > 0 && sold.every(({ id }) => ownedEpisodeIds.has(id));
  }

  const volume = volumes.find(({ publicId }) => publicId === volumePublicId);

  return volume !== undefined && ownsVolume(volume, ownedEpisodeIds);
};

const PaidNotice = ({ children }: { children: ReactNode }) => (
  <output className="block rounded-control border border-success px-4 py-3 text-sm text-success">
    {children}
  </output>
);

/**
 * Says the purchase is complete once it is recorded, and that the payment is
 * being confirmed until then.
 */
const SeriesPurchaseState = async ({
  locale,
  seriesId,
  tenantId,
  ...purchase
}: SeriesCheckout) => {
  const state = await getMySeriesPurchaseState(tenantId, seriesId, locale);

  if (!state.ok) {
    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Message message="storefront.series.checkout_state_error" />
          </SectionError.Title>
          <SectionError.Description>{state.message}</SectionError.Description>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  return (
    <PaidNotice>
      {ownsPurchase(purchase, state.ownedEpisodeIds) ? (
        <Message message="storefront.series.checkout_complete" />
      ) : (
        <Message message="storefront.series.checkout_success" />
      )}
    </PaidNotice>
  );
};

const SeriesCheckoutOutcome = ({
  checkout,
  ...purchase
}: Pick<SeriesCheckoutSearchParams, "checkout"> & SeriesCheckout) => {
  if (checkout === "success") {
    return (
      <SectionErrorBoundary
        title={
          <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
            <Message message="storefront.series.checkout_state_error" />
          </Suspense>
        }
      >
        <Suspense
          fallback={
            <PaidNotice>
              <SkeletonLine className="h-4 w-full" />
            </PaidNotice>
          }
        >
          <SeriesPurchaseState {...purchase} />
        </Suspense>
      </SectionErrorBoundary>
    );
  }

  if (checkout === "cancelled") {
    return (
      <output className="block rounded-control border border-warning px-4 py-3 text-sm text-warning">
        <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
          <Message message="storefront.series.checkout_cancelled" />
        </Suspense>
      </output>
    );
  }

  if (checkout === "error") {
    return (
      <p
        className="rounded-control border border-destructive px-4 py-3 text-sm text-destructive"
        role="alert"
      >
        <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
          <Message message="storefront.series.checkout_error" />
        </Suspense>
      </p>
    );
  }

  return null;
};

const RETURN_PARAMS = [
  "checkout",
  "remainder",
  "session_id",
  "volume",
] as const;

/**
 * What the series page says to a reader coming back from buying a volume or
 * the rest of the series. The three outcomes are one state of one thing, so
 * they are decided here; a reader who arrived any other way sees nothing.
 *
 * A success is worded by what the reader holds: the provider's notification
 * records the purchase, usually before the reader is back. Until it does, the
 * episodes are still locked, and the notice says the payment is being confirmed.
 *
 * It reads the query, so it sits in a `<Suspense>` of its own, and the series
 * read the rest of the page waits on comes before any request data.
 */
export const SeriesCheckoutNotice = async ({
  searchParams,
  ...series
}: Omit<SeriesCheckout, "volumePublicId"> & {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) => {
  const { checkout, volume } = parseSeriesCheckoutSearchParams(
    await searchParams
  );

  return checkout ? (
    <>
      <SeriesCheckoutOutcome
        checkout={checkout}
        volumePublicId={volume}
        {...series}
      />
      <ReturnNoticeCleaner params={RETURN_PARAMS} />
    </>
  ) : null;
};
