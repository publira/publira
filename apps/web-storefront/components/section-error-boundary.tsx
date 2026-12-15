import * as SectionError from "@publira/ui-components/section-error";
import * as SectionErrorCatch from "@publira/ui-components/section-error-fallback";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import type { ReactNode } from "react";
import { Suspense } from "react";

import { Message } from "#components/message";

interface SectionErrorBoundaryProps {
  children: ReactNode;
  /**
   * Names the section that is missing: "Could not show the recommended works".
   */
  title: ReactNode;
}

/**
 * Section-level error boundary for the tenant site. Wrap a section's
 * `<Suspense>` with it, so `retry()` puts that section's own skeleton back
 * while the re-run is in flight.
 *
 * This is the component-level counterpart of `(site)/error.tsx`: a failure that
 * makes the whole route meaningless still belongs to that one. A `try` /
 * `catch` around each read is no way to pick between the two: a throw inside a
 * `"use cache"` scope is not observable from the awaiting caller.
 */
export const SectionErrorBoundary = ({
  children,
  title,
}: SectionErrorBoundaryProps) => (
  <SectionErrorCatch.Root
    fallback={
      <SectionError.Root>
        <SectionError.Heading>
          <SectionError.Title>{title}</SectionError.Title>
          <SectionError.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
              <Message message="storefront.errors.page_description" />
            </Suspense>
          </SectionError.Description>
        </SectionError.Heading>
        <SectionError.Actions>
          <SectionErrorCatch.Retry>
            <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
              <Message message="storefront.common.retry" />
            </Suspense>
          </SectionErrorCatch.Retry>
        </SectionError.Actions>
        <SectionErrorCatch.Digest>
          <Suspense fallback={<SkeletonLine className="h-3 w-16" />}>
            <Message message="storefront.common.error_id" />
          </Suspense>
        </SectionErrorCatch.Digest>
      </SectionError.Root>
    }
  >
    {children}
  </SectionErrorCatch.Root>
);
