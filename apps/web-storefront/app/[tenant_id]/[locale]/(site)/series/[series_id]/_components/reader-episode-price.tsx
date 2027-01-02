import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { Message } from "#components/message";
import { getLocale } from "#lib/locale";
import { getMySeriesPurchaseState } from "#lib/series-purchases";
import { resolveAccessToken } from "#lib/session";

/**
 * One row's price as this reader should see it: what already opens the episode
 * to them, in place of a price they will not be charged, or `children`, the
 * price every reader sees.
 *
 * A ticket is said beside the price, because it runs out and the price is what
 * the episode costs again then. A member of staff sees the list as the readers
 * it is sold to do.
 *
 * Member-specific, so the caller holds `children` as the fallback of the
 * `<Suspense>` around it. A read that failed leaves the price in place.
 */
export const ReaderEpisodePrice = async ({
  children,
  episodeId,
  isFreePeriodOpen,
  seriesId,
  tenantId,
}: {
  children: ReactNode;
  episodeId: string;
  /** Whether `children` says until when the episode is free to everyone. */
  isFreePeriodOpen: boolean;
  seriesId: string;
  tenantId: string;
}) => {
  // A guest holds nothing, so the call would only spend their read allowance.
  if (!(await resolveAccessToken())) {
    return children;
  }

  const locale = await getLocale();
  const state = await getMySeriesPurchaseState(tenantId, seriesId, locale);

  if (!state.ok) {
    return children;
  }

  if (state.ownedEpisodeIds.has(episodeId)) {
    return (
      <>
        {isFreePeriodOpen ? children : null}
        <span className="text-success">
          <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
            <Message message="storefront.series.episode_owned" />
          </Suspense>
        </span>
      </>
    );
  }

  const source = state.entitlementSources.get(episodeId);

  if (source === "creator") {
    return (
      <span className="text-success">
        <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
          <Message message="storefront.series.episode_creator_access" />
        </Suspense>
      </span>
    );
  }

  if (source === "subscription") {
    return (
      <span className="text-success">
        <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
          <Message message="storefront.series.episode_included_in_plan" />
        </Suspense>
      </span>
    );
  }

  if (source === "access_ticket") {
    return (
      <>
        {children}
        <span className="text-success">
          <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
            <Message message="storefront.series.episode_ticket_access" />
          </Suspense>
        </span>
      </>
    );
  }

  return children;
};
