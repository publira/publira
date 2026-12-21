import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import { Button } from "@publira/ui-components/button";
import * as ConfirmDialog from "@publira/ui-components/confirm-dialog";
import * as Field from "@publira/ui-components/field";
import { Input } from "@publira/ui-components/input";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import Image from "next/image";
import { Suspense } from "react";

import { Message } from "#components/message";
import { getMessages } from "#lib/get-messages";
import { tenantBrandingVariant } from "#lib/tenant-branding-image";
import type { TenantBrandingImage } from "#lib/tenant-branding-image";

import { updateTenantLogoAction } from "../_lib/actions";

const FORM_ID = "tenant-logo-form";

interface TenantLogoFormProps {
  logo: TenantBrandingImage | null;
  tenantId: string;
}

/**
 * Uploads and deletes the tenant's logo. Both post to one Action, told apart by
 * `intent`, and a save redraws the card from the stored logo.
 */
export const TenantLogoForm = async ({
  logo,
  tenantId,
}: TenantLogoFormProps) => {
  const t = await getMessages();
  // The stored master carries its own width and height, so the preview is laid
  // out at the logo's real aspect ratio instead of a guessed one.
  const preview = tenantBrandingVariant(logo);

  return (
    <ConsoleSection.Root>
      <ConsoleSection.Header>
        <ConsoleSection.Heading>
          <ConsoleSection.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-24" />}>
              <Message message="admin.settings.logo.title" />
            </Suspense>
          </ConsoleSection.Title>
          <ConsoleSection.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
              <Message message="admin.settings.logo.description" />
            </Suspense>
          </ConsoleSection.Description>
        </ConsoleSection.Heading>
      </ConsoleSection.Header>

      <ActionForm.Root
        action={updateTenantLogoAction}
        className="grid gap-5"
        id={FORM_ID}
      >
        <input name="tenant_id" type="hidden" value={tenantId} />

        <Field.Root>
          <Field.Label>
            <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
              <Message message="admin.settings.logo.current" />
            </Suspense>
          </Field.Label>
          <Field.Content>
            {preview ? (
              <Image
                alt={t("admin.settings.logo.current")}
                className="h-16 w-auto max-w-full rounded-control border bg-card object-contain"
                height={preview.height}
                src={preview.url}
                width={preview.width}
              />
            ) : (
              <p className="text-sm text-muted-foreground">
                <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
                  <Message message="admin.settings.logo.unset" />
                </Suspense>
              </p>
            )}
          </Field.Content>
        </Field.Root>

        <ActionForm.Fieldset>
          <Field.Root>
            <Field.Label>
              <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
                <Message message="admin.settings.logo.file" />
              </Suspense>
            </Field.Label>
            <Field.Content>
              <Input
                accept="image/jpeg,image/png,image/webp"
                name="logo"
                type="file"
              />
              <Field.Description>
                <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
                  <Message message="admin.settings.logo.file_description" />
                </Suspense>
              </Field.Description>
            </Field.Content>
          </Field.Root>
        </ActionForm.Fieldset>

        <div className="flex justify-end gap-2">
          {preview ? (
            <ActionForm.Fieldset>
              <ConfirmDialog.Root>
                <Suspense fallback={<SkeletonButton className="w-20" />}>
                  <ConfirmDialog.Trigger
                    render={<Button type="button" variant="outline" />}
                  >
                    <Message message="admin.settings.delete" />
                  </ConfirmDialog.Trigger>
                </Suspense>
                <ConfirmDialog.Content>
                  <ConfirmDialog.Header>
                    <ConfirmDialog.Title>
                      <Suspense
                        fallback={<SkeletonLine className="h-5 w-48" />}
                      >
                        <Message message="admin.settings.logo.delete_title" />
                      </Suspense>
                    </ConfirmDialog.Title>
                    <ConfirmDialog.Description>
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-72" />}
                      >
                        <Message message="admin.settings.logo.delete_description" />
                      </Suspense>
                    </ConfirmDialog.Description>
                  </ConfirmDialog.Header>
                  <ConfirmDialog.Footer>
                    <Suspense fallback={<SkeletonButton className="w-20" />}>
                      <ConfirmDialog.Cancel>
                        <Message message="admin.common.cancel" />
                      </ConfirmDialog.Cancel>
                    </Suspense>
                    <Suspense fallback={<SkeletonButton className="w-20" />}>
                      <ConfirmDialog.Action
                        form={FORM_ID}
                        name="intent"
                        value="delete"
                      >
                        <Message message="admin.settings.delete_action" />
                      </ConfirmDialog.Action>
                    </Suspense>
                  </ConfirmDialog.Footer>
                </ConfirmDialog.Content>
              </ConfirmDialog.Root>
            </ActionForm.Fieldset>
          ) : null}
          <Suspense fallback={<SkeletonButton className="w-32" />}>
            <ActionForm.Submit name="intent" value="upload">
              <ActionForm.Idle>
                <Message message="admin.settings.logo.submit" />
              </ActionForm.Idle>
              <ActionForm.Pending>
                <Message message="admin.settings.saving" />
              </ActionForm.Pending>
            </ActionForm.Submit>
          </Suspense>
        </div>
      </ActionForm.Root>
    </ConsoleSection.Root>
  );
};
