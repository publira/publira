import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { LocaleLink } from "#components/locale-link";
import { Message } from "#components/message";
import { PaidPrice } from "#components/paid-price";
import { ReturnNoticeCleaner } from "#components/return-notice-cleaner";
import { ReturnStateErrorCatch } from "#components/return-state-error-catch";
import { SectionErrorBoundary } from "#components/section-error-boundary";
import { getEpisodeViewer } from "#lib/catalog";
import { getLocale } from "#lib/locale";
import { findMyEpisodePurchase } from "#lib/purchases";
import { resolveAccessToken } from "#lib/session";

import type { PurchaseSearchParams } from "../_lib/purchase-search-params";

interface EpisodeCheckout {
  /** The provider's checkout the return URL names, or empty. */
  checkoutSessionId: string;
  episodePublicId: string;
  seriesPublicId: string;
  tenantId: string;
}

/**
 * Whether the reader holds the episode's purchase now. The purchases list
 * answers nothing when it cannot be read, so the read the body is opened from
 * is asked as well.
 */
const isEpisodePurchaseRecorded = async ({
  checkoutSessionId,
  episodePublicId,
  seriesPublicId,
  tenantId,
}: EpisodeCheckout): Promise<boolean> => {
  const [locale, accessToken] = await Promise.all([
    getLocale(),
    resolveAccessToken(),
  ]);

  if (await findMyEpisodePurchase(tenantId, episodePublicId, locale)) {
    return true;
  }

  const viewer = await getEpisodeViewer(
    tenantId,
    seriesPublicId,
    episodePublicId,
    accessToken,
    locale,
    checkoutSessionId
  );

  return viewer.ok && viewer.value?.entitlementSource === "purchase";
};

/** Says the purchase is complete once it is recorded, and `children` until then. */
const EpisodePurchaseState = async ({
  children,
  ...checkout
}: EpisodeCheckout & { children: ReactNode }) =>
  (await isEpisodePurchaseRecorded(checkout)) ? (
    <Message message="storefront.episode.checkout_complete" />
  ) : (
    children
  );

/**
 * What the reader paid for the episode, once the provider's notification has
 * recorded the purchase: the amount, and the price before a promotion code
 * struck through beside it with the code named. Nothing while the purchase is
 * not recorded yet; the library lists it from then on.
 */
const CheckoutPaid = async ({
  episodePublicId,
  tenantId,
}: {
  episodePublicId: string;
  tenantId: string;
}) => {
  const locale = await getLocale();

  const purchase = await findMyEpisodePurchase(
    tenantId,
    episodePublicId,
    locale
  );

  if (!purchase || purchase.coinsSpent) {
    return null;
  }

  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-2 tabular-nums">
      <span>
        <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
          <Message message="storefront.episode.checkout_paid" />
        </Suspense>
      </span>
      <PaidPrice
        currency={purchase.currency}
        listPrice={purchase.listPrice}
        locale={locale}
        price={purchase.priceAtPurchase}
        promotionCode={purchase.promotionCode}
      />
    </span>
  );
};

interface CheckoutNoticeProps extends EpisodeCheckout {
  checkout: PurchaseSearchParams["checkout"];
  /** The tenant's word for its coins in the reader's locale. */
  coinName: string;
  /** The public id of the pack the reader comes back from buying, or empty. */
  coinPack: PurchaseSearchParams["coin_pack"];
}

/**
 * What the episode says to a reader coming back from the payment provider.
 * The three outcomes are one state of one thing, so they are decided here
 * rather than as three conditions on the page; a reader who arrived any other
 * way sees nothing.
 *
 * A success is worded by what is recorded: the webhook records the purchase,
 * usually before the reader is back. Until it does, the body is still locked,
 * and the notice says the payment is being confirmed.
 *
 * It also says that the reader paid what the payment page showed. The checkout
 * prices the episode when it starts, so a campaign that ended after this page
 * quoted it was charged at the regular price, and a page rendered now no
 * longer knows which one the reader saw. Once the purchase is recorded, the
 * notice says what they paid, and the library keeps it written down.
 *
 * A reader the gate sent to buy a pack of coins comes back with the pack
 * named, and is told about the coins rather than the episode: the episode is
 * still theirs to pay for with them once the pack's payment is confirmed.
 */
const CheckoutOutcome = ({
  checkout,
  checkoutSessionId,
  coinName,
  coinPack,
  episodePublicId,
  seriesPublicId,
  tenantId,
}: CheckoutNoticeProps) => {
  if (coinPack && checkout === "success") {
    return (
      <output className="block rounded-control border border-success px-4 py-3 text-sm text-success">
        <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
          <Message
            message="storefront.episode.coin_pack_success"
            values={{ coin_name: coinName }}
          />
        </Suspense>
      </output>
    );
  }

  if (coinPack && checkout === "cancelled") {
    return (
      <output className="block rounded-control border border-warning px-4 py-3 text-sm text-warning">
        <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
          <Message message="storefront.episode.coin_pack_cancelled" />
        </Suspense>
      </output>
    );
  }

  if (checkout === "success") {
    const confirming = (
      <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
        <Message message="storefront.episode.checkout_success" />
      </Suspense>
    );

    return (
      <output className="grid gap-1 rounded-control border border-success px-4 py-3 text-sm text-success">
        <span>
          <ReturnStateErrorCatch fallback={confirming}>
            <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
              <EpisodePurchaseState
                checkoutSessionId={checkoutSessionId}
                episodePublicId={episodePublicId}
                seriesPublicId={seriesPublicId}
                tenantId={tenantId}
              >
                {confirming}
              </EpisodePurchaseState>
            </Suspense>
          </ReturnStateErrorCatch>
        </span>
        <SectionErrorBoundary
          title={
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="storefront.episode.checkout_paid_error" />
            </Suspense>
          }
        >
          <Suspense fallback={null}>
            <CheckoutPaid
              episodePublicId={episodePublicId}
              tenantId={tenantId}
            />
          </Suspense>
        </SectionErrorBoundary>
        <span>
          <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
            <Message message="storefront.episode.checkout_charged" />
          </Suspense>{" "}
          <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
            <LocaleLink
              className="underline underline-offset-4"
              href="/my/library"
            >
              <Message message="storefront.episode.checkout_view_purchases" />
            </LocaleLink>
          </Suspense>
        </span>
      </output>
    );
  }

  if (checkout === "cancelled") {
    return (
      <output className="block rounded-control border border-warning px-4 py-3 text-sm text-warning">
        <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
          <Message message="storefront.episode.checkout_cancelled" />
        </Suspense>
      </output>
    );
  }

  if (checkout === "error") {
    return (
      <p
        className="block rounded-control border border-destructive px-4 py-3 text-sm text-destructive"
        role="alert"
      >
        <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
          <Message message="storefront.episode.checkout_error" />
        </Suspense>
      </p>
    );
  }

  return null;
};

const RETURN_PARAMS = ["checkout", "coin_pack", "session_id"] as const;

/**
 * The checkout's outcome, said once. `session_id` has done its work by the
 * time this is on screen: the reads it keys ran for the render that shows it.
 */
export const CheckoutNotice = (props: CheckoutNoticeProps) =>
  props.checkout ? (
    <>
      <CheckoutOutcome {...props} />
      <ReturnNoticeCleaner params={RETURN_PARAMS} />
    </>
  ) : null;
