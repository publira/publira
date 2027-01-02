import * as SectionError from "@publira/ui-components/section-error";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { LocaleLink } from "#components/locale-link";
import { Message } from "#components/message";
import { PaidPrice } from "#components/paid-price";
import { ReturnNoticeCleaner } from "#components/return-notice-cleaner";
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

/** What the payment came to, over where the reader finds what they paid. */
const PaidNotice = ({ children }: { children: ReactNode }) => (
  <output className="grid gap-1 rounded-control border border-success px-4 py-3 text-sm text-success">
    {children}
    <span>
      <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
        <Message message="storefront.episode.checkout_charged" />
      </Suspense>{" "}
      <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
        <LocaleLink className="underline underline-offset-4" href="/my/library">
          <Message message="storefront.episode.checkout_view_purchases" />
        </LocaleLink>
      </Suspense>
    </span>
  </output>
);

/**
 * Where the reader's payment stands: complete once the provider's notification
 * has recorded the purchase, with the amount and the price before a promotion
 * code struck through beside it with the code named, and being confirmed until
 * then.
 *
 * The read the body is opened from is asked as well, where the purchases list
 * names no purchase or could not be read, so that the notice never doubts a
 * payment beside the body it opened. It names no amount, and the library lists
 * the purchase from then on.
 */
const CheckoutPaymentState = async ({
  checkoutSessionId,
  episodePublicId,
  seriesPublicId,
  tenantId,
}: EpisodeCheckout) => {
  const [locale, accessToken] = await Promise.all([
    getLocale(),
    resolveAccessToken(),
  ]);

  const result = await findMyEpisodePurchase(tenantId, episodePublicId, locale);

  if (result.ok && result.purchase) {
    const { purchase } = result;

    return (
      <PaidNotice>
        <span>
          <Message message="storefront.episode.checkout_complete" />
        </span>
        {purchase.coinsSpent ? null : (
          <span className="inline-flex flex-wrap items-baseline gap-x-2 tabular-nums">
            <span>
              <Message message="storefront.episode.checkout_paid" />
            </span>
            <PaidPrice
              currency={purchase.currency}
              listPrice={purchase.listPrice}
              locale={locale}
              price={purchase.priceAtPurchase}
              promotionCode={purchase.promotionCode}
            />
          </span>
        )}
      </PaidNotice>
    );
  }

  const viewer = await getEpisodeViewer(
    tenantId,
    seriesPublicId,
    episodePublicId,
    accessToken,
    locale,
    checkoutSessionId
  );

  if (viewer.ok && viewer.value?.entitlementSource === "purchase") {
    return (
      <PaidNotice>
        <span>
          <Message message="storefront.episode.checkout_complete" />
        </span>
      </PaidNotice>
    );
  }

  if (!result.ok) {
    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Message message="storefront.episode.checkout_state_error" />
          </SectionError.Title>
          <SectionError.Description>{result.message}</SectionError.Description>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  return (
    <PaidNotice>
      <span>
        <Message message="storefront.episode.checkout_success" />
      </span>
    </PaidNotice>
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
    return (
      <SectionErrorBoundary
        title={
          <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
            <Message message="storefront.episode.checkout_state_error" />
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
          <CheckoutPaymentState
            checkoutSessionId={checkoutSessionId}
            episodePublicId={episodePublicId}
            seriesPublicId={seriesPublicId}
            tenantId={tenantId}
          />
        </Suspense>
      </SectionErrorBoundary>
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
