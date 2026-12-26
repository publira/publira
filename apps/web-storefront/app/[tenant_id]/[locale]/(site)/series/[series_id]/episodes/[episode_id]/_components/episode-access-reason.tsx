import { SkeletonLine } from "@publira/ui-components/skeleton";
import { formatDateTime } from "@publira/utils";
import { Suspense } from "react";

import { Message } from "#components/message";
import { getEpisodeViewer } from "#lib/catalog";
import type { EpisodeAccessState } from "#lib/catalog";
import { getLocale } from "#lib/locale";
import { resolveAccessToken } from "#lib/session";

/**
 * Says beside the price that the body is open because the reader is credited
 * on it or holds a staff role, which `entitled` alone does not tell apart from
 * a purchase. A purchase and a ticket are what a reader expects to open a paid
 * episode, so they get no reason; they get the reader's own end instead,
 * since the viewing period beside it is what a purchase made now would give,
 * which says nothing about what the reader already holds. It shares the body's
 * private read and cache entry, so a failure is the body's to report.
 */
export const EpisodeAccessReason = async ({
  access,
  checkoutSessionId,
  episodePublicId,
  seriesPublicId,
  tenantId,
  timeZone,
}: {
  /** The anonymous read's answer; a body free to everyone needs no reason. */
  access: EpisodeAccessState;
  checkoutSessionId: string;
  episodePublicId: string;
  seriesPublicId: string;
  tenantId: string;
  /** The tenant's time zone, which the end of the reader's access is in. */
  timeZone: string;
}) => {
  if (access === "free") {
    return null;
  }

  const [locale, accessToken] = await Promise.all([
    getLocale(),
    resolveAccessToken(),
  ]);

  if (!accessToken) {
    return null;
  }

  const viewer = await getEpisodeViewer(
    tenantId,
    seriesPublicId,
    episodePublicId,
    accessToken,
    locale,
    checkoutSessionId
  );

  if (!viewer.ok) {
    return null;
  }

  if (viewer.value?.entitlementSource === "creator") {
    return (
      <span>
        <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
          <Message message="storefront.episode.creator_access" />
        </Suspense>
      </span>
    );
  }

  // Staff open an episode to check it, so the line also says what a reader it
  // is sold to sees in place of the pages.
  if (viewer.value?.entitlementSource === "staff") {
    return (
      <span>
        <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
          <Message message="storefront.episode.staff_access" />
        </Suspense>
      </span>
    );
  }

  const source = viewer.value?.entitlementSource;

  if (source !== "purchase" && source !== "access_ticket") {
    return null;
  }

  const endsAt = viewer.value?.entitlementEndsAt ?? "";

  return (
    <span className="tabular-nums">
      <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
        {endsAt ? (
          <Message
            message="storefront.episode.access_until"
            values={{
              date: formatDateTime(endsAt, {
                fallback: "-",
                locale,
                timeZone,
              }),
            }}
          />
        ) : (
          <Message message="storefront.episode.access_no_expiry" />
        )}
      </Suspense>
    </span>
  );
};
