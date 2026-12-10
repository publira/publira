import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { Message } from "#components/message";

import { PublishAtInput } from "../../_components/publish-at-input";
import type { EpisodeEditActionState } from "../episode-edit-types";

interface EpisodeScheduleFormProps {
  /**
   * What follows the time inside the section: the submission of a returned
   * episode, which goes out without moving its time.
   */
  children?: ReactNode;
  /** Whether saving a time puts the episode in review rather than scheduling it. */
  reviewRequired?: boolean;
  seriesPublicId: string;
  episodeId: string;
  episodePublicId: string;
  scheduledAt?: string;
  action: (
    prevState: EpisodeEditActionState,
    formData: FormData
  ) => Promise<EpisodeEditActionState>;
  tenantId: string;
  /** The tenant's zone, `null` when it could not be read. */
  timeZone: string | null;
}

export const EpisodeScheduleForm = ({
  children,
  reviewRequired = false,
  seriesPublicId,
  episodeId,
  episodePublicId,
  scheduledAt = "",
  action,
  tenantId,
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
      <input name="tenant_id" type="hidden" value={tenantId} />
      <input name="series_public_id" type="hidden" value={seriesPublicId} />
      <input name="episode_id" type="hidden" value={episodeId} />
      <input name="episode_public_id" type="hidden" value={episodePublicId} />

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
        <ActionForm.Submit>
          <ActionForm.Idle>
            <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
              <Message message="admin.series.episodes.schedule_update" />
            </Suspense>
          </ActionForm.Idle>
          <ActionForm.Pending>
            <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
              <Message message="admin.series.episodes.updating" />
            </Suspense>
          </ActionForm.Pending>
        </ActionForm.Submit>
      </div>
    </ActionForm.Root>
    {children}
  </ConsoleSection.Root>
);
