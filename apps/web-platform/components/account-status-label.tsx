import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";

/**
 * The status of an operator, an end user, or a tenant member; an unknown status
 * shows as stored.
 */
export const AccountStatusLabel = ({ status }: { status: string }) => {
  switch (status) {
    case "active": {
      return (
        <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
          <Message message="platform.common.account_status.active" />
        </Suspense>
      );
    }

    case "inactive": {
      return (
        <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
          <Message message="platform.common.account_status.inactive" />
        </Suspense>
      );
    }

    case "suspended": {
      return (
        <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
          <Message message="platform.common.account_status.suspended" />
        </Suspense>
      );
    }

    default: {
      return status;
    }
  }
};
