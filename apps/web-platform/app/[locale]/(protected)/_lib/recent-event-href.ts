import { encodePath } from "@publira/utils";

import type { PlatformDashboardRecentEvent } from "#lib/dashboard";

/**
 * The page a recent event's target opens. Each kind's `target` is the public
 * id of a different table in `ListRecentPlatformEventsAcrossTenants` — a
 * tenant, a platform user, an end user — so each goes to the page that looks
 * that table up.
 */
export const buildRecentEventHref = (
  event: Pick<PlatformDashboardRecentEvent, "eventType" | "target">
): string | null => {
  if (!event.target) {
    return null;
  }

  switch (event.eventType) {
    case "tenant_created": {
      return encodePath("tenants", event.target);
    }

    case "operator_role_granted": {
      return encodePath("operators", event.target);
    }

    case "end_user_created": {
      return encodePath("users", event.target);
    }

    default: {
      return null;
    }
  }
};
