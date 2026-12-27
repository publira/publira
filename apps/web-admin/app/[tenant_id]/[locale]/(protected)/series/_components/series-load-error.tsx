import { LinkButton } from "@publira/ui-components/button";
import * as SectionError from "@publira/ui-components/section-error";
import Link from "next/link";
import type { ReactNode } from "react";

import { Message } from "#components/message";

/** The way out of {@link SeriesLoadError} on a screen reached from the list. */
export const BackToSeriesListLink = () => (
  <LinkButton render={<Link href="/series" />} variant="outline">
    <Message message="admin.series.back_to_list" />
  </LinkButton>
);

/** Stands in for a screen of one series when that series could not be read. */
export const SeriesLoadError = ({
  children,
  message,
}: {
  /**
   * Links out of the screen. The new-episode page gives none: its header
   * already holds a **Back to list** button, which leads to the episodes.
   */
  children?: ReactNode;
  message: string;
}) => (
  <SectionError.Root>
    <SectionError.Heading>
      <SectionError.Title>
        <Message message="admin.series.detail_error" />
      </SectionError.Title>
      <SectionError.Description>{message}</SectionError.Description>
    </SectionError.Heading>
    {children ? <SectionError.Actions>{children}</SectionError.Actions> : null}
  </SectionError.Root>
);
