import { FormMessage } from "@publira/ui-components/form-message";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";

import type { EditEpisodeSectionProps } from "../_lib/edit-episode-context";
import {
  readApprovedEpisodeEditable,
  resolveEditEpisodeContext,
} from "../_lib/edit-episode-context";

/**
 * The note over a tab of an approved episode, saying which saves send it back
 * to review, to a member who can make them.
 */
export const ApprovedEpisodeNotice = async ({
  params,
}: EditEpisodeSectionProps) => {
  const editable = await readApprovedEpisodeEditable(
    await resolveEditEpisodeContext(params)
  );

  if (!editable) {
    return null;
  }

  return (
    <FormMessage>
      <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
        <Message message="admin.series.episodes.review.approved_notice" />
      </Suspense>
    </FormMessage>
  );
};
