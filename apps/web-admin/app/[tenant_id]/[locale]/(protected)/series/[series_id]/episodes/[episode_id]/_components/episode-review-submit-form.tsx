import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";

import type {
  EpisodeEditActionState,
  EpisodeTarget,
} from "../episode-edit-types";
import { EpisodeTargetFields } from "./episode-target-fields";

interface EpisodeReviewSubmitFormProps {
  action: (
    prevState: EpisodeEditActionState,
    formData: FormData
  ) => Promise<EpisodeEditActionState>;
  /** Whether a Tenant admin sent the episode back, rather than never seeing it. */
  returned: boolean;
  target: EpisodeTarget;
}

/**
 * Puts a scheduled episode in front of a Tenant admin without moving its
 * time: one returned for changes, once they are made, or one scheduled while
 * the tenant did not yet require review.
 */
export const EpisodeReviewSubmitForm = ({
  action,
  returned,
  target,
}: EpisodeReviewSubmitFormProps) => (
  <ActionForm.Root
    action={action}
    className="grid gap-3 border-t border-border pt-4"
  >
    <EpisodeTargetFields target={target} />

    <p className="text-sm text-muted-foreground">
      <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
        {returned ? (
          <Message message="admin.series.episodes.review.submit_returned_description" />
        ) : (
          <Message message="admin.series.episodes.review.submit_unreviewed_description" />
        )}
      </Suspense>
    </p>

    <div className="flex justify-end gap-2">
      <Suspense fallback={<SkeletonButton className="w-40" />}>
        <ActionForm.Submit variant="outline">
          <ActionForm.Idle>
            <Message message="admin.series.episodes.review.submit" />
          </ActionForm.Idle>
          <ActionForm.Pending>
            <Message message="admin.series.episodes.review.submitting" />
          </ActionForm.Pending>
        </ActionForm.Submit>
      </Suspense>
    </div>
  </ActionForm.Root>
);
