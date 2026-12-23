import * as AutoRefresh from "@publira/ui-components/auto-refresh";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";

/**
 * How often the screen asks again while a run is unfinished. The worker takes
 * a run up within seconds, and reading a long period takes longer, so a few
 * seconds shows the change soon without asking the API every moment.
 */
const REFRESH_INTERVAL_MS = 5000;

/**
 * Refreshes the screen while `runIds`, the runs on the list still pending or
 * running, are unfinished. The worker finishes a run with nothing this console
 * can hear, and the reads behind the screen are uncached, so a refresh is what
 * shows it finished. A run started or finished changes the `key`, so the
 * refreshing stops only on runs that have not moved.
 */
export const RefreshWhileUnfinished = ({
  runIds,
}: {
  runIds: readonly string[];
}) => (
  <AutoRefresh.Root intervalMs={REFRESH_INTERVAL_MS} key={runIds.join(" ")}>
    <div className="flex flex-wrap items-center gap-3">
      <p className="text-sm text-muted-foreground">
        <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
          <Message message="admin.reconciliation.refresh_stopped" />
        </Suspense>
      </p>
      <AutoRefresh.Button>
        <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
          <Message message="admin.reconciliation.check_again" />
        </Suspense>
      </AutoRefresh.Button>
    </div>
  </AutoRefresh.Root>
);
