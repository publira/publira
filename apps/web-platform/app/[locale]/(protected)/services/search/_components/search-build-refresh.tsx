import * as AutoRefresh from "@publira/ui-components/auto-refresh";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";

/**
 * How often a pending build is asked about again. The worker looks for a
 * build to run every 30 seconds, and a small catalog is indexed in a few, so
 * a third of that pass shows the switch soon after it happens.
 */
const REFRESH_INTERVAL_MS = 10_000;

/**
 * Refreshes the page while the saved settings are not the ones answering:
 * while the worker builds the index a save named, and after a build that
 * failed, which the worker retries on every pass. The build completes in the
 * worker, not in anything this console submits, so no Action is there to
 * revalidate the screen when the search moves over. The settings saved as
 * another `revision` are another build, which is watched from the start.
 */
export const SearchBuildRefresh = ({ revision }: { revision: bigint }) => (
  <AutoRefresh.Root intervalMs={REFRESH_INTERVAL_MS} key={String(revision)}>
    <div className="flex flex-wrap items-center gap-3">
      <p className="text-sm text-muted-foreground">
        <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
          <Message message="platform.search.status.refresh_stopped" />
        </Suspense>
      </p>
      <AutoRefresh.Button>
        <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
          <Message message="platform.search.status.check_again" />
        </Suspense>
      </AutoRefresh.Button>
    </div>
  </AutoRefresh.Root>
);
