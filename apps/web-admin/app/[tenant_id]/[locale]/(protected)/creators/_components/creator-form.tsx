import * as ActionForm from "@publira/ui-components/action-form";
import * as Field from "@publira/ui-components/field";
import { Input } from "@publira/ui-components/input";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Textarea } from "@publira/ui-components/textarea";
import { Suspense } from "react";

import * as ImageCropDialog from "#components/image-crop/crop-dialog";
import { Message } from "#components/message";
import { getMessages } from "#lib/get-messages";

import { CREATOR_NAME_MAX_LENGTH } from "../creator-types";
import type { CreatorListItem } from "../creator-types";
import * as CreatorIcon from "./creator-icon-controls";

interface CreatorFormProps {
  mode: "create" | "update";
  action: (
    prevState: ActionForm.State,
    formData: FormData
  ) => Promise<ActionForm.State>;
  initialCreator?: CreatorListItem;
  tenantId: string;
}

/** Awaits the catalog for its placeholders, which are attributes rather than nodes. */
export const CreatorForm = async ({
  mode,
  action,
  initialCreator,
  tenantId,
}: CreatorFormProps) => {
  const t = await getMessages();
  const isUpdate = mode === "update";
  const iconImageUrl = initialCreator?.iconImageUrl ?? "";

  return (
    <ActionForm.Root action={action} className="grid gap-4">
      <input name="tenant_id" type="hidden" value={tenantId} />
      <input name="creator_id" type="hidden" value={initialCreator?.id ?? ""} />

      <ActionForm.Fieldset className="grid gap-4">
        <Field.Root>
          <Field.Label required>
            <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
              <Message message="admin.creators.form.name" />
            </Suspense>
          </Field.Label>
          <Field.Content>
            <Input
              defaultValue={initialCreator?.name}
              maxLength={CREATOR_NAME_MAX_LENGTH}
              name="name"
              placeholder={t("admin.creators.form.name_placeholder")}
              required
              type="text"
            />
            <ActionForm.FieldError name="name" />
          </Field.Content>
        </Field.Root>

        <Field.Root>
          <Field.Label>
            <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
              <Message message="admin.creators.form.profile" />
            </Suspense>
          </Field.Label>
          <Field.Content>
            <Textarea
              defaultValue={initialCreator?.profileText}
              name="profile_text"
              placeholder={t("admin.creators.form.profile_placeholder")}
              rows={5}
            />
            <ActionForm.FieldError name="profile_text" />
            <Field.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
                <Message message="admin.creators.form.profile_description" />
              </Suspense>
            </Field.Description>
          </Field.Content>
        </Field.Root>

        {/*
          The saved icon's timestamp keys the field, so a save that replaced
          or removed the icon remounts it: the picked file, its frame, and the
          deletion checkbox all belong to that save and none of them mean
          anything afterwards.
        */}
        <CreatorIcon.Root
          iconImageUrl={iconImageUrl}
          key={initialCreator?.iconImageUpdatedAt ?? ""}
        >
          <Field.Root>
            <Field.Label>
              <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
                <Message message="admin.creators.form.icon" />
              </Suspense>
            </Field.Label>
            <Field.Content>
              <CreatorIcon.Preview />
              <CreatorIcon.FileInput />
              <ActionForm.FieldError name="icon_image" />
              <Suspense
                fallback={<SkeletonButton className="w-30" size="sm" />}
              >
                <CreatorIcon.Adjust>
                  <Message message="admin.image_crop.adjust" />
                </CreatorIcon.Adjust>
              </Suspense>
              {isUpdate && iconImageUrl ? (
                <CreatorIcon.Clear>
                  <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
                    <Message message="admin.creators.form.clear_icon" />
                  </Suspense>
                </CreatorIcon.Clear>
              ) : null}
              <Field.Description>
                <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
                  <Message message="admin.creators.form.icon_description" />
                </Suspense>
              </Field.Description>
            </Field.Content>

            <CreatorIcon.CropDialog>
              <ImageCropDialog.Title>
                <Suspense fallback={<SkeletonLine className="h-6 w-40" />}>
                  <Message message="admin.creators.form.icon_crop_title" />
                </Suspense>
              </ImageCropDialog.Title>
            </CreatorIcon.CropDialog>
          </Field.Root>
        </CreatorIcon.Root>
      </ActionForm.Fieldset>

      <div className="mt-2 flex justify-end gap-2">
        <Suspense fallback={<SkeletonButton className="w-32" />}>
          <ActionForm.Submit>
            <ActionForm.Idle>
              {isUpdate ? (
                <Message message="admin.creators.form.update" />
              ) : (
                <Message message="admin.creators.form.create" />
              )}
            </ActionForm.Idle>
            <ActionForm.Pending>
              <Message message="admin.creators.form.submitting" />
            </ActionForm.Pending>
          </ActionForm.Submit>
        </Suspense>
      </div>
    </ActionForm.Root>
  );
};
