import { FormMessage } from "@publira/ui-components/form-message";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { DEFAULT_TIME_ZONE } from "@publira/utils";
import { Suspense } from "react";

import { Message } from "#components/message";

/**
 * Stands where a date field says which zone it is entered in, while the
 * tenant's zone could not be read and the field is closed for it.
 */
export const TimeZoneUnavailableMessage = () => (
  <FormMessage variant="destructive">
    <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
      <Message message="admin.common.time_zone_unavailable.entry" />
    </Suspense>
  </FormMessage>
);

/**
 * Said on a screen that works out its days or its default period on its own,
 * while the tenant's zone could not be read and they are counted in
 * {@link DEFAULT_TIME_ZONE} instead.
 */
export const TimeZoneFallbackNotice = () => (
  <FormMessage variant="warning">
    <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
      <Message
        message="admin.common.time_zone_unavailable.period"
        values={{ time_zone: DEFAULT_TIME_ZONE }}
      />
    </Suspense>
  </FormMessage>
);
