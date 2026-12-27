import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { Message } from "#components/message";

import { PublishAtInput } from "../../_components/publish-at-input";
import type {
  EpisodeEditActionState,
  EpisodeTarget,
} from "../episode-edit-types";
import { EpisodeTargetFields } from "./episode-target-fields";

interface EpisodeScheduleFormProps {
  /**
   * What follows the time inside the section: the submission of a returned
   * episode, which goes out without moving its time.
   */
  children?: ReactNode;
  /** Whether saving a time puts the episode in review rather than scheduling it. */
  reviewRequired?: boolean;
  scheduledAt?: string;
  action: (
    prevState: EpisodeEditActionState,
    formData: FormData
  ) => Promise<EpisodeEditActionState>;
  target: EpisodeTarget;
  /** The tenant's zone, `null` when it could not be read. */
  timeZone: string | null;
}

export const EpisodeScheduleForm = ({
  children,
  reviewRequired = false,
  scheduledAt = "",
  action,
  target,
  timeZone,
}: EpisodeScheduleFormProps) => (
  <ConsoleSection.Root>
    <ConsoleSection.Header>
      <ConsoleSection.Heading>
        <ConsoleSection.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-32" />}>
            <Message message="admin.series.episodes.schedule_title" />
          </Suspense>
        </ConsoleSection.Title>
        <ConsoleSection.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
            <Message message="admin.series.episodes.schedule_description" />
          </Suspense>
        </ConsoleSection.Description>
        {reviewRequired ? (
          <ConsoleSection.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
              <Message message="admin.series.episodes.review.schedule_note" />
            </Suspense>
          </ConsoleSection.Description>
        ) : null}
      </ConsoleSection.Heading>
    </ConsoleSection.Header>
    <ActionForm.Root action={action} className="grid gap-4">
      <EpisodeTargetFields target={target} />

      <ActionForm.Fieldset>
        <PublishAtInput initialValue={scheduledAt} timeZone={timeZone}>
          {timeZone ? (
            <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
              <Message
                message="admin.series.episodes.schedule_publish_at_description"
                values={{ time_zone: timeZone }}
              />
            </Suspense>
          ) : null}
        </PublishAtInput>
      </ActionForm.Fieldset>

      <div className="mt-2 flex justify-end gap-2">
        <Suspense fallback={<SkeletonButton className="w-40" />}>
          <ActionForm.Submit>
            <ActionForm.Idle>
              <Message message="admin.series.episodes.schedule_update" />
            </ActionForm.Idle>
            <ActionForm.Pending>
              <Message message="admin.series.episodes.updating" />
            </ActionForm.Pending>
          </ActionForm.Submit>
        </Suspense>
      </div>
    </ActionForm.Root>
    {children}
  </ConsoleSection.Root>
);
