import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import { FormMessage } from "@publira/ui-components/form-message";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import * as SubmitGate from "#components/submit-gate";

import type {
  EpisodeCreatorCredit,
  EpisodeEditActionState,
} from "../episode-edit-types";
import { EpisodeCreatorCreditsField } from "./episode-creator-credits-field";
import type {
  CreatorOption,
  CreatorRoleOption,
} from "./episode-creator-credits-field";

export const EpisodeCreatorCreditsForm = ({
  action,
  creatorRoles,
  creatorRolesErrorMessage,
  creators,
  creatorsErrorMessage,
  episodeId,
  episodePublicId,
  initialCredits,
  seriesPublicId,
  sharesLocked,
  tenantId,
}: {
  action: (
    prevState: EpisodeEditActionState,
    formData: FormData
  ) => Promise<EpisodeEditActionState>;
  creatorRoles: CreatorRoleOption[];
  creatorRolesErrorMessage?: string;
  creators: CreatorOption[];
  creatorsErrorMessage?: string;
  episodeId: string;
  episodePublicId: string;
  initialCredits: EpisodeCreatorCredit[];
  seriesPublicId: string;
  /** See `EpisodeCreatorCreditsField`. */
  sharesLocked: boolean;
  tenantId: string;
}) => {
  // Without either list a row cannot say who it credits or in what role, so
  // the credits are closed until both can be read.
  const closed = Boolean(creatorsErrorMessage || creatorRolesErrorMessage);

  return (
    <ConsoleSection.Root>
      <ConsoleSection.Header>
        <ConsoleSection.Heading>
          <ConsoleSection.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
              <Message message="admin.series.episodes.credits.title" />
            </Suspense>
          </ConsoleSection.Title>
          <ConsoleSection.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
              <Message message="admin.series.episodes.credits.description" />
            </Suspense>
          </ConsoleSection.Description>
          <ConsoleSection.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
              <Message message="admin.series.form.creators_share_description" />
            </Suspense>
          </ConsoleSection.Description>
        </ConsoleSection.Heading>
      </ConsoleSection.Header>
      <ActionForm.Root action={action} className="grid gap-4">
        <input name="tenant_id" type="hidden" value={tenantId} />
        <input name="series_public_id" type="hidden" value={seriesPublicId} />
        <input name="episode_id" type="hidden" value={episodeId} />
        <input name="episode_public_id" type="hidden" value={episodePublicId} />
        {/* The stored shares already passed the server's cap, so the form opens
          submittable. */}
        <SubmitGate.Root initialSubmittable>
          {creatorsErrorMessage ? (
            <FormMessage variant="destructive">
              {creatorsErrorMessage}
            </FormMessage>
          ) : null}
          {creatorRolesErrorMessage ? (
            <FormMessage variant="destructive">
              {creatorRolesErrorMessage}
            </FormMessage>
          ) : null}
          <ActionForm.Fieldset className="grid gap-4" disabled={closed}>
            <EpisodeCreatorCreditsField
              creatorRoles={creatorRoles}
              creators={creators}
              initialCredits={initialCredits}
              sharesLocked={sharesLocked}
            />
          </ActionForm.Fieldset>
          <div className="flex justify-end">
            <Suspense fallback={<SkeletonButton className="w-32" />}>
              <SubmitGate.Submit disabled={closed}>
                <ActionForm.Idle>
                  <Message message="admin.series.episodes.credits.save" />
                </ActionForm.Idle>
                <ActionForm.Pending>
                  <Message message="admin.series.episodes.credits.saving" />
                </ActionForm.Pending>
              </SubmitGate.Submit>
            </Suspense>
          </div>
        </SubmitGate.Root>
      </ActionForm.Root>
    </ConsoleSection.Root>
  );
};
