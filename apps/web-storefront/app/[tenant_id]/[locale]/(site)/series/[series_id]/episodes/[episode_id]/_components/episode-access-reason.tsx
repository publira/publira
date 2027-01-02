import type { Locale } from "@publira/i18n";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { formatDateTime } from "@publira/utils";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { Message } from "#components/message";
import { getEpisodeViewer, isPublicEpisodeBody } from "#lib/catalog";
import type { EpisodeAccessState } from "#lib/catalog";
import { getLocale } from "#lib/locale";
import { getMySeriesPurchaseState } from "#lib/series-purchases";
import { resolveAccessToken } from "#lib/session";

/** What the reader holds of the episode, in the words of the series page. */
const Hold = ({ children }: { children: ReactNode }) => (
  <span className="text-success">{children}</span>
);

/** When the reader's hold on the episode ends, or that it does not. */
const HoldEnd = ({
  endsAt,
  locale,
  timeZone,
}: {
  /** RFC3339, or empty where it does not end. */
  endsAt: string;
  locale: Locale;
  timeZone: string;
}) => (
  <span className="tabular-nums">
    <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
      {endsAt ? (
        <Message
          message="storefront.episode.access_until"
          values={{
            date: formatDateTime(endsAt, { fallback: "-", locale, timeZone }),
          }}
        />
      ) : (
        <Message message="storefront.episode.access_no_expiry" />
      )}
    </Suspense>
  </span>
);

interface EpisodeAccessReasonProps {
  /** The anonymous read's answer. */
  access: EpisodeAccessState;
  checkoutSessionId: string;
  children: ReactNode;
  episodePublicId: string;
  /** Whether `children` says until when the episode is free to everyone. */
  isFreePeriodOpen: boolean;
  seriesId: string;
  seriesPublicId: string;
  tenantId: string;
  /** The tenant's time zone, which the end of the reader's access is in. */
  timeZone: string;
}

/**
 * What opens the episode to the signed-in reader: the grant the API names, with
 * a purchase told apart as the episode they own or the one they rent. It stays
 * `purchase` where nothing says which: what they own could not be read, or the
 * access has no end while a rental always has one, so that a plan or a staff
 * role holds the episode open as well and the API names the rental alone.
 */
const readHold = async ({
  access,
  accessToken,
  checkoutSessionId,
  episodePublicId,
  locale,
  seriesId,
  seriesPublicId,
  tenantId,
}: Omit<
  EpisodeAccessReasonProps,
  "children" | "isFreePeriodOpen" | "timeZone"
> & { accessToken: string; locale: Locale }) => {
  const [viewer, purchases] = await Promise.all([
    // A body free to everyone is answered as free to its owner too, so only
    // the purchases tell them apart.
    isPublicEpisodeBody(access)
      ? undefined
      : getEpisodeViewer(
          tenantId,
          seriesPublicId,
          episodePublicId,
          accessToken,
          locale,
          checkoutSessionId
        ),
    getMySeriesPurchaseState(tenantId, seriesId, locale),
  ]);

  const entitlement = viewer?.ok ? viewer.value : undefined;
  const source = entitlement?.entitlementSource;
  const endsAt = entitlement?.entitlementEndsAt ?? "";

  if (source === "creator" || !purchases.ok) {
    return { endsAt, entitled: source !== undefined, kind: source };
  }

  if (purchases.holds.get(episodePublicId)?.owned) {
    return { endsAt, entitled: source !== undefined, kind: "owned" } as const;
  }

  return {
    endsAt,
    entitled: source !== undefined,
    kind: source === "purchase" && endsAt ? ("rental" as const) : source,
  };
};

/**
 * The episode's price as this reader should see it, and what opens the episode
 * to them: a purchase, their plan, a ticket, their credit, or a staff role, and
 * until when. What the reader will not be charged for again stands in place of
 * `children`, the price every reader sees. A ticket or a rental that ends stands
 * beside it, because the episode is for sale to them again afterwards, and so
 * does the staff role, whose holder sees the price the readers do.
 *
 * The hold and its end are said apart, because the API names one grant and the
 * end of the last one: a ticket of a reader who also subscribes runs out before
 * the time they can read until.
 *
 * Member-specific, so the caller holds `children` as the fallback of the
 * `<Suspense>` around it. It shares the body's private read and cache entry, so
 * that read's failure is the body's to report, and a failure of either leaves
 * out what only it could say.
 */
export const EpisodeAccessReason = async ({
  children,
  isFreePeriodOpen,
  timeZone,
  ...episode
}: EpisodeAccessReasonProps) => {
  const [locale, accessToken] = await Promise.all([
    getLocale(),
    resolveAccessToken(),
  ]);

  if (!accessToken) {
    return children;
  }

  const { endsAt, entitled, kind } = await readHold({
    ...episode,
    accessToken,
    locale,
  });

  const end = <HoldEnd endsAt={endsAt} locale={locale} timeZone={timeZone} />;

  if (kind === "creator") {
    return (
      <span>
        <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
          <Message message="storefront.episode.creator_access" />
        </Suspense>
      </span>
    );
  }

  if (kind === "owned") {
    return (
      <>
        {isFreePeriodOpen ? children : null}
        <Hold>
          <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
            <Message message="storefront.series.episode_owned" />
          </Suspense>
        </Hold>
        {entitled ? end : null}
      </>
    );
  }

  // A plan has an end only once the reader has set it to cancel. While it
  // renews, "no expiry" would promise more than the plan does.
  if (kind === "subscription") {
    return (
      <>
        <Hold>
          <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
            <Message message="storefront.series.episode_included_in_plan" />
          </Suspense>
        </Hold>
        {endsAt ? end : null}
      </>
    );
  }

  if (kind === "access_ticket") {
    return (
      <>
        {endsAt ? children : null}
        <Hold>
          <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
            <Message message="storefront.series.episode_ticket_access" />
          </Suspense>
        </Hold>
        {end}
      </>
    );
  }

  if (kind === "rental") {
    return (
      <>
        {children}
        <Hold>
          <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
            <Message message="storefront.episode.rented" />
          </Suspense>
        </Hold>
        {end}
      </>
    );
  }

  if (kind === "purchase") {
    return (
      <>
        {endsAt ? children : null}
        {end}
      </>
    );
  }

  // Staff open an episode to check it, so the line also says what a reader it
  // is sold to sees in place of the pages.
  if (kind === "staff") {
    return (
      <>
        {children}
        <span>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="storefront.episode.staff_access" />
          </Suspense>
        </span>
      </>
    );
  }

  return children;
};
