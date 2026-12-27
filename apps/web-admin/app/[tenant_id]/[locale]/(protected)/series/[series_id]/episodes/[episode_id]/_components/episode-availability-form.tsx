import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import type {
  EpisodeAvailabilityOverride,
  SurfaceAvailabilityValue,
} from "#lib/surface-availability";

import { EpisodeAvailabilityField } from "../../_components/episode-availability-field";
import type { EpisodeTarget } from "../episode-edit-types";
import { EpisodeTargetFields } from "./episode-target-fields";

interface EpisodeAvailabilityFormProps {
  action: (
    prevState: ActionForm.State,
    formData: FormData
  ) => Promise<ActionForm.State>;
  /**
   * What the episode states of its own. Seeded once per mount: the page keys
   * this form by it, so a saved change remounts it.
   */
  initialAvailability: EpisodeAvailabilityOverride;
  seriesAvailability?: SurfaceAvailabilityValue;
  target: EpisodeTarget;
}

export const EpisodeAvailabilityForm = ({
  action,
  initialAvailability,
  seriesAvailability,
  target,
}: EpisodeAvailabilityFormProps) => (
  <ConsoleSection.Root>
    <ConsoleSection.Header>
      <ConsoleSection.Heading>
        <ConsoleSection.Title>
          <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
            <Message message="admin.series.episodes.availability.title" />
          </Suspense>
        </ConsoleSection.Title>
        <ConsoleSection.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
            <Message message="admin.series.episodes.availability.description" />
          </Suspense>
        </ConsoleSection.Description>
      </ConsoleSection.Heading>
    </ConsoleSection.Header>
    <ActionForm.Root action={action} className="grid gap-4">
      <EpisodeTargetFields target={target} />

      <ActionForm.Fieldset>
        <EpisodeAvailabilityField
          initialValue={initialAvailability}
          seriesAvailability={seriesAvailability}
        />
      </ActionForm.Fieldset>

      <div className="mt-2 flex justify-end gap-2">
        <Suspense fallback={<SkeletonButton className="w-40" />}>
          <ActionForm.Submit>
            <ActionForm.Idle>
              <Message message="admin.series.episodes.availability.update" />
            </ActionForm.Idle>
            <ActionForm.Pending>
              <Message message="admin.series.episodes.updating" />
            </ActionForm.Pending>
          </ActionForm.Submit>
        </Suspense>
      </div>
    </ActionForm.Root>
  </ConsoleSection.Root>
);
