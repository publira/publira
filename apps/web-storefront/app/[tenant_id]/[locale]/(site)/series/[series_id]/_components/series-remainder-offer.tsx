import type { Locale } from "@publira/i18n";
import { Button, LinkButton } from "@publira/ui-components/button";
import * as SectionError from "@publira/ui-components/section-error";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { formatPercent, formatPrice } from "@publira/utils";
import { Suspense } from "react";

import { LocaleField } from "#components/locale-field";
import { LocaleLink } from "#components/locale-link";
import { Message } from "#components/message";
import * as PaymentProviderChoice from "#components/payment-provider-choice";
import { episodeSaleDestination } from "#lib/app-payments";
import type { TenantSales } from "#lib/app-payments";
import { loginHref } from "#lib/auth-shared";
import type { EpisodeItem } from "#lib/catalog";
import { getMySeriesPurchaseState } from "#lib/series-purchases";

import { startSeriesRemainderCheckoutAction } from "../_lib/actions";

/**
 * Every episode the reader does not hold yet, in one checkout: how many, what
 * they cost together, and what the series takes off buying them one by one.
 *
 * Member-specific — the quote leaves out what the reader already holds — so it
 * sits in a `<Suspense>` of its own above the episode list, and renders nothing
 * while the API quotes no sale: nothing left to buy, more left than one
 * checkout lists, or a reader credited on one of them. A read that failed says
 * so in place of the offer, since there is no price to quote without it.
 *
 * The sale is of permanent copies, so it holds episodes the reader can read
 * without it: one their plan opens, and one in a free reading period. A line
 * for each says so, since the list below marks those rows as open to them while
 * the price counts them. Neither says for how long a copy can be read, which
 * is each episode's own reading period to set.
 *
 * The button says the price includes tax while the tenant states a rate, and
 * the choice of provider stands above it while the site has more than one.
 *
 * Offered only where the site takes payments and the tenant's currency is
 * known, so a site that sells nothing never asks what the reader holds. A
 * guest goes to sign in and comes back to the series, since a purchase belongs
 * to an account.
 */
export const SeriesRemainderOffer = async ({
  episodes,
  locale,
  sales,
  seriesId,
  seriesPublicId,
  tenantId,
}: {
  /** Every episode the series page lists. */
  episodes: readonly EpisodeItem[];
  locale: Locale;
  /** Where the tenant can sell right now, and in which currency. */
  sales: TenantSales;
  seriesId: string;
  seriesPublicId: string;
  tenantId: string;
}) => {
  const { currency } = sales;

  if (!(sales.web && currency)) {
    return null;
  }

  const state = await getMySeriesPurchaseState(tenantId, seriesId, locale);

  if (!state.ok) {
    return (
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
              <Message message="storefront.series.remainder_error" />
            </Suspense>
          </SectionError.Title>
          <SectionError.Description>{state.message}</SectionError.Description>
        </SectionError.Heading>
      </SectionError.Root>
    );
  }

  const { holds, ownedEpisodeIds, remainder, signedIn } = state;

  if (!remainder) {
    return null;
  }

  const episodesForSale = episodes.filter(
    ({ id, price, purchaseSurface }) =>
      price > 0 &&
      episodeSaleDestination(purchaseSurface, sales) === "web" &&
      !ownedEpisodeIds.has(id)
  );

  const planOpensSome = episodesForSale.some(
    ({ publicId }) => holds.get(publicId)?.entitlementSource === "subscription"
  );

  const freePeriodOpensSome = episodesForSale.some(({ freeUntil }) =>
    Boolean(freeUntil)
  );

  const buyValues = {
    count: remainder.episodeCount,
    price: formatPrice(remainder.price, { currency, locale }),
  };

  const buyLabel = sales.taxIncluded ? (
    <Message
      message="storefront.series.remainder_buy_tax_included"
      values={buyValues}
    />
  ) : (
    <Message message="storefront.series.remainder_buy" values={buyValues} />
  );

  return (
    <PaymentProviderChoice.Root
      providers={sales.paymentProviders}
      tenantId={tenantId}
    >
      <div className="grid gap-3">
        <PaymentProviderChoice.Picker />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {signedIn ? (
            <form action={startSeriesRemainderCheckoutAction}>
              <LocaleField />
              <PaymentProviderChoice.Input />
              <input name="tenantId" type="hidden" value={tenantId} />
              <input name="seriesId" type="hidden" value={seriesId} />
              <input
                name="seriesPublicId"
                type="hidden"
                value={seriesPublicId}
              />
              <Suspense fallback={<SkeletonButton className="w-64" />}>
                <Button type="submit" variant="outline">
                  {buyLabel}
                </Button>
              </Suspense>
            </form>
          ) : (
            <Suspense fallback={<SkeletonButton className="w-64" />}>
              <LinkButton
                render={
                  <LocaleLink href={loginHref(`/series/${seriesPublicId}`)} />
                }
                variant="outline"
              >
                {buyLabel}
              </LinkButton>
            </Suspense>
          )}
          {remainder.discountPercent > 0 ? (
            <p className="text-sm text-muted-foreground">
              <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
                <Message
                  message="storefront.series.remainder_discount"
                  values={{
                    list_price: formatPrice(remainder.listPrice, {
                      currency,
                      locale,
                    }),
                    percent: formatPercent(remainder.discountPercent / 100, {
                      fractionDigits: 0,
                      locale,
                    }),
                  }}
                />
              </Suspense>
            </p>
          ) : null}
        </div>
        {planOpensSome ? (
          <p className="text-sm text-muted-foreground">
            <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
              <Message message="storefront.series.remainder_plan_note" />
            </Suspense>
          </p>
        ) : null}
        {freePeriodOpensSome ? (
          <p className="text-sm text-muted-foreground">
            <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
              <Message message="storefront.series.remainder_free_period_note" />
            </Suspense>
          </p>
        ) : null}
      </div>
    </PaymentProviderChoice.Root>
  );
};
