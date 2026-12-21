import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonButton } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { EyeCatchFormField } from "#components/eye-catch/form-field";
import { Message } from "#components/message";

import type { LabelActionState, LabelListItem } from "../label-types";

interface LabelEyeCatchFormProps {
  action: (
    prevState: LabelActionState,
    formData: FormData
  ) => Promise<LabelActionState>;
  initialLabel: LabelListItem;
  tenantId: string;
}

export const LabelEyeCatchForm = ({
  action,
  initialLabel,
  tenantId,
}: LabelEyeCatchFormProps) => (
  <ActionForm.Root action={action} className="grid gap-4">
    <input name="tenant_id" type="hidden" value={tenantId} />
    <input name="label_id" type="hidden" value={initialLabel.id} />
    <input name="label_public_id" type="hidden" value={initialLabel.publicId} />

    {/* A save refreshes the page with the eye-catch it stored, and the new
        timestamp remounts the field so the picked file and the delete toggle
        do not outlive the save they were sent with. */}
    <EyeCatchFormField
      eyeCatchImageUpdatedAt={initialLabel.eyeCatchImageUpdatedAt}
      key={initialLabel.eyeCatchImageUpdatedAt}
      variants={initialLabel.eyeCatchImageVariants}
    />

    <div className="flex justify-end">
      <Suspense fallback={<SkeletonButton className="w-40" />}>
        <ActionForm.Submit>
          <ActionForm.Idle>
            <Message message="admin.labels.form.eye_catch_update" />
          </ActionForm.Idle>
          <ActionForm.Pending>
            <Message message="admin.labels.form.submitting" />
          </ActionForm.Pending>
        </ActionForm.Submit>
      </Suspense>
    </div>
  </ActionForm.Root>
);
