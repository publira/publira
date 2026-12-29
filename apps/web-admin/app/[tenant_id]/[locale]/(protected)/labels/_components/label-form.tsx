import * as ActionForm from "@publira/ui-components/action-form";
import * as Field from "@publira/ui-components/field";
import { Input } from "@publira/ui-components/input";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import { getMessages } from "#lib/get-messages";
import { ARTWORK_IMAGE_ACCEPT } from "#lib/image-format";

import { LABEL_NAME_MAX_LENGTH } from "../label-types";
import type { LabelListItem } from "../label-types";

interface LabelFormProps {
  mode: "create" | "update";
  action: (
    prevState: ActionForm.State,
    formData: FormData
  ) => Promise<ActionForm.State>;
  initialLabel?: LabelListItem;
  tenantId: string;
}

/**
 * Awaits the catalog for the name's placeholder, which is an attribute rather
 * than a node. A create redirects from the Action (see `createLabelAction`).
 */
export const LabelForm = async ({
  mode,
  action,
  initialLabel,
  tenantId,
}: LabelFormProps) => {
  const t = await getMessages();
  const isUpdate = mode === "update";

  return (
    <ActionForm.Root action={action} className="grid gap-4">
      <input name="tenant_id" type="hidden" value={tenantId} />
      <input name="label_id" type="hidden" value={initialLabel?.id ?? ""} />

      <ActionForm.Fieldset className="grid gap-4">
        <Field.Root>
          <Field.Label required>
            <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
              <Message message="admin.labels.form.name" />
            </Suspense>
          </Field.Label>
          <Field.Content>
            <Input
              defaultValue={initialLabel?.name}
              maxLength={LABEL_NAME_MAX_LENGTH}
              name="name"
              placeholder={t("admin.labels.form.name_placeholder")}
              required
              type="text"
            />
            <ActionForm.FieldError name="name" />
          </Field.Content>
        </Field.Root>

        {isUpdate ? null : (
          <Field.Root>
            <Field.Label>
              <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
                <Message message="admin.labels.form.eye_catch" />
              </Suspense>
            </Field.Label>
            <Field.Content>
              <Input
                accept={ARTWORK_IMAGE_ACCEPT}
                name="eye_catch_image"
                type="file"
              />
              <ActionForm.FieldError name="eye_catch_image" />
              <Field.Description>
                <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
                  <Message message="admin.labels.form.eye_catch_description" />
                </Suspense>
              </Field.Description>
            </Field.Content>
          </Field.Root>
        )}
      </ActionForm.Fieldset>

      <div className="mt-2 flex justify-end gap-2">
        <Suspense fallback={<SkeletonButton className="w-32" />}>
          <ActionForm.Submit>
            <ActionForm.Idle>
              {isUpdate ? (
                <Message message="admin.labels.form.update" />
              ) : (
                <Message message="admin.labels.form.create" />
              )}
            </ActionForm.Idle>
            <ActionForm.Pending>
              <Message message="admin.labels.form.submitting" />
            </ActionForm.Pending>
          </ActionForm.Submit>
        </Suspense>
      </div>
    </ActionForm.Root>
  );
};
