import { Fieldset } from "@publira/ui-components/fieldset";
import { FormMessage } from "@publira/ui-components/form-message";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import type { ReactNode } from "react";
import { Suspense } from "react";

import { Message } from "#components/message";

import type { EditEpisodeSectionProps } from "../_lib/edit-episode-context";
import {
  readPublishedEpisodeHeld,
  resolveEditEpisodeContext,
} from "../_lib/edit-episode-context";

/**
 * The note over a tab whose controls {@link PublishedEpisodeFieldset}
 * disables, saying who makes those changes and how an Editor gets them back.
 */
export const PublishedEpisodeNotice = async ({
  params,
}: EditEpisodeSectionProps) => {
  const held = await readPublishedEpisodeHeld(
    await resolveEditEpisodeContext(params)
  );

  if (!held) {
    return null;
  }

  return (
    <FormMessage>
      <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
        <Message message="admin.series.episodes.published_admin_only" />
      </Suspense>
    </FormMessage>
  );
};

/**
 * A section whose change would send an approved episode back to review,
 * disabled for a member {@link readPublishedEpisodeHeld} holds off and left
 * as it is for everyone else. The fieldset lays out as its children would.
 */
export const PublishedEpisodeFieldset = async ({
  children,
  params,
}: EditEpisodeSectionProps & { children: ReactNode }) => {
  const held = await readPublishedEpisodeHeld(
    await resolveEditEpisodeContext(params)
  );

  if (!held) {
    return children;
  }

  return (
    <Fieldset className="contents" disabled>
      {children}
    </Fieldset>
  );
};
