import type { Locale } from "@publira/i18n";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { Message } from "#components/message";
import { ReturnNoticeCleaner } from "#components/return-notice-cleaner";
import { ReturnStateErrorCatch } from "#components/return-state-error-catch";
import type { VolumeItem } from "#lib/catalog";
import { getMySeriesPurchaseState } from "#lib/series-purchases";

import { parseSeriesCheckoutSearchParams } from "../_lib/checkout-search-params";
import type { SeriesCheckoutSearchParams } from "../_lib/checkout-search-params";
import { ownsVolume } from "../_lib/volume-ownership";

interface SeriesCheckout {
  locale: Locale;
  seriesId: string;
  tenantId: string;
  /** The public id of the volume paid for, empty for the rest of the series. */
  volumePublicId: string;
  volumes: VolumeItem[];
}

/**
 * Whether what the reader paid for is theirs now. The rest of the series is
 * once the API has none of it left to quote. It quotes nothing for a series it
 * cannot sell either, which a reader who owns none of it is told apart by.
 */
const isSeriesPurchaseRecorded = async ({
  locale,
  seriesId,
  tenantId,
  volumePublicId,
  volumes,
}: SeriesCheckout): Promise<boolean> => {
  const state = await getMySeriesPurchaseState(tenantId, seriesId, locale);

  if (!state.ok) {
    return false;
  }

  if (!volumePublicId) {
    return state.remainder === null && state.ownedEpisodeIds.size > 0;
  }

  const volume = volumes.find(({ publicId }) => publicId === volumePublicId);

  return volume !== undefined && ownsVolume(volume, state.ownedEpisodeIds);
};

/** Says the purchase is complete once it is recorded, and `children` until then. */
const SeriesPurchaseState = async ({
  children,
  ...checkout
}: SeriesCheckout & { children: ReactNode }) =>
  (await isSeriesPurchaseRecorded(checkout)) ? (
    <Message message="storefront.series.checkout_complete" />
  ) : (
    children
  );

const SeriesCheckoutOutcome = ({
  checkout,
  ...purchase
}: Pick<SeriesCheckoutSearchParams, "checkout"> & SeriesCheckout) => {
  if (checkout === "success") {
    const confirming = (
      <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
        <Message message="storefront.series.checkout_success" />
      </Suspense>
    );

    return (
      <output className="block rounded-control border border-success px-4 py-3 text-sm text-success">
        <ReturnStateErrorCatch fallback={confirming}>
          <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
            <SeriesPurchaseState {...purchase}>
              {confirming}
            </SeriesPurchaseState>
          </Suspense>
        </ReturnStateErrorCatch>
      </output>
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
