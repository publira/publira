import { MISSING_VALUE } from "@publira/utils";
import Link from "next/link";

import type { PlatformDashboardRecentEvent } from "#lib/dashboard";

import { buildRecentEventHref } from "../_lib/recent-event-href";

/**
 * The tenant, operator, or reader a recent event is about, named and linked to
 * its page. A server of the release before `target_name` sends no name, so the
 * public id stands in for it.
 */
export const RecentEventTarget = ({
  event,
}: {
  event: PlatformDashboardRecentEvent;
}) => {
  const href = buildRecentEventHref(event);
  const label = event.targetName || event.target;

  if (href) {
    return (
      <Link
        className="text-primary underline-offset-4 hover:underline"
        href={href}
      >
        {label}
      </Link>
    );
  }

  return <span>{label || MISSING_VALUE}</span>;
};
