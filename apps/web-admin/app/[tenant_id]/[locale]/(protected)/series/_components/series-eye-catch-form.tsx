import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonButton } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { EyeCatchFormField } from "#components/eye-catch/form-field";
import { Message } from "#components/message";
import { SettledToast } from "#components/settled-toast";

import type { SeriesActionState, SeriesListItem } from "../series-types";

interface SeriesEyeCatchFormProps {
  action: (
    prevState: SeriesActionState,
    formData: FormData
  ) => Promise<SeriesActionState>;
  series: Pick<
    SeriesListItem,
    "eyeCatchImageUpdatedAt" | "eyeCatchImageVariants" | "id" | "publicId"
  >;
  tenantId: string;
}

/**
 * The series' eye-catch. A save answers in a toast, as the basics tab's saves
 * do once they redirect, so the series screen reports success one way. It
 * sends the image and the ids alone, so a save leaves the rest of the series
 * as it is stored, whatever has been saved since this tab was opened.
 */
export const SeriesEyeCatchForm = ({
  action,
  series,
  tenantId,
}: SeriesEyeCatchFormProps) => (
  <ActionForm.Root action={action} className="grid gap-4" showSuccess={false}>
    <SettledToast />
    <input name="tenant_id" type="hidden" value={tenantId} />
    <input name="series_id" type="hidden" value={series.id} />
    <input name="series_public_id" type="hidden" value={series.publicId} />

    {/* A save refreshes the page with the eye-catch it stored, and the new
        timestamp remounts the field so the picked file and the delete toggle
        do not outlive the save they were sent with. */}
    <EyeCatchFormField
      eyeCatchImageUpdatedAt={series.eyeCatchImageUpdatedAt}
      key={series.eyeCatchImageUpdatedAt}
      variants={series.eyeCatchImageVariants}
    />

    <div className="flex justify-end">
      <Suspense fallback={<SkeletonButton className="w-40" />}>
        <ActionForm.Submit>
          <ActionForm.Idle>
            <Message message="admin.series.form.eye_catch_update" />
          </ActionForm.Idle>
          <ActionForm.Pending>
            <Message message="admin.series.form.submitting" />
          </ActionForm.Pending>
        </ActionForm.Submit>
      </Suspense>
    </div>
  </ActionForm.Root>
);
