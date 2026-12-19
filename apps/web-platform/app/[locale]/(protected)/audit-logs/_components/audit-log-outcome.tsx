import { Badge } from "@publira/ui-components/badge";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";

/**
 * How an entry ended, in the operator's language. The server records
 * `success` or `failure`; any other value, an empty one included, reads as
 * unknown rather than being shown raw.
 */
export const AuditLogOutcome = ({ outcome }: { outcome: string }) => {
  switch (outcome) {
    case "success": {
      return (
        <Badge tone="success">
          <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
            <Message message="platform.audit.outcome.success" />
          </Suspense>
        </Badge>
      );
    }

    case "failure": {
      return (
        <Badge tone="destructive">
          <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
            <Message message="platform.audit.outcome.failure" />
          </Suspense>
        </Badge>
      );
    }

    default: {
      return (
        <Badge tone="muted">
          <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
            <Message message="platform.audit.outcome.unknown" />
          </Suspense>
        </Badge>
      );
    }
  }
};
