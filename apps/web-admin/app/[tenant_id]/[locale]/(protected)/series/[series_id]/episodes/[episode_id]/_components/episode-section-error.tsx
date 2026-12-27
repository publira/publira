import * as SectionError from "@publira/ui-components/section-error";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import type { ReactNode } from "react";
import { Suspense } from "react";

import { SectionErrorBoundary } from "#components/section-error-boundary";

export const EpisodeSectionError = ({
  message,
  title,
}: {
  message: string;
  title: ReactNode;
}) => (
  <SectionError.Root>
    <SectionError.Heading>
      <SectionError.Title>
        <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
          {title}
        </Suspense>
      </SectionError.Title>
      <SectionError.Description>{message}</SectionError.Description>
    </SectionError.Heading>
  </SectionError.Root>
);

/**
 * What keeps a failure no copy describes to the one section that met it, under
 * the title {@link EpisodeSectionError} gives the failures that have copy.
 */
export const EpisodeSectionBoundary = ({
  children,
  title,
}: {
  children: ReactNode;
  title: ReactNode;
}) => (
  <SectionErrorBoundary
    title={
      <Suspense fallback={<SkeletonLine className="h-5 w-64" />}>
        {title}
      </Suspense>
    }
  >
    {children}
  </SectionErrorBoundary>
);
