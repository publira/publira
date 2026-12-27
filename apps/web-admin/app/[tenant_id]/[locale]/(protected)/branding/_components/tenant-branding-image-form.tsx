import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import { Button } from "@publira/ui-components/button";
import * as ConfirmDialog from "@publira/ui-components/confirm-dialog";
import * as Field from "@publira/ui-components/field";
import { Input } from "@publira/ui-components/input";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { cn } from "@publira/utils";
import Image from "next/image";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { Message } from "#components/message";
import { getMessages } from "#lib/get-messages";
import type { AdminMessageAccessor } from "#lib/messages";
import { tenantBrandingVariant } from "#lib/tenant-branding-image";
import type {
  TenantBrandingImage,
  TenantBrandingImageKind,
} from "#lib/tenant-branding-image";

import { updateTenantBrandingImageAction } from "../_lib/actions";

interface BrandingImageCard {
  alt: (t: AdminMessageAccessor) => string;
  current: ReactNode;
  deleteDescription: ReactNode;
  deleteTitle: ReactNode;
  description: ReactNode;
  file: ReactNode;
  fileDescription: ReactNode;
  previewClassName: string;
  /**
   * The preview's height in CSS pixels, for an image whose stored master is far
   * larger than the preview: `next/image` builds the 1x and 2x candidates from
   * the `width` and `height` it is given, and the master's own size would have
   * the image server send several megapixels for a thumbnail. An image without
   * one is laid out from the master's size.
   */
  previewHeight?: number;
  submit: ReactNode;
  title: ReactNode;
  unset: ReactNode;
}

/** The copy and the preview of each image's card. */
const BRANDING_IMAGE_CARDS: Record<TenantBrandingImageKind, BrandingImageCard> =
  {
    icon: {
      alt: (t) => t("admin.settings.icon.current"),
      current: <Message message="admin.settings.icon.current" />,
      deleteDescription: (
        <Message message="admin.settings.icon.delete_description" />
      ),
      deleteTitle: <Message message="admin.settings.icon.delete_title" />,
      description: <Message message="admin.settings.icon.description" />,
      file: <Message message="admin.settings.icon.file" />,
      fileDescription: (
        <Message message="admin.settings.icon.file_description" />
      ),
      submit: <Message message="admin.settings.icon.submit" />,
      title: <Message message="admin.settings.icon.title" />,
      unset: <Message message="admin.settings.icon.unset" />,
      previewClassName: cn("size-16"),
    },
    logo: {
      alt: (t) => t("admin.settings.logo.current"),
      current: <Message message="admin.settings.logo.current" />,
      deleteDescription: (
        <Message message="admin.settings.logo.delete_description" />
      ),
      deleteTitle: <Message message="admin.settings.logo.delete_title" />,
      description: <Message message="admin.settings.logo.description" />,
      file: <Message message="admin.settings.logo.file" />,
      fileDescription: (
        <Message message="admin.settings.logo.file_description" />
      ),
      submit: <Message message="admin.settings.logo.submit" />,
      title: <Message message="admin.settings.logo.title" />,
      unset: <Message message="admin.settings.logo.unset" />,
      previewClassName: cn("h-16 w-auto max-w-full"),
    },
    sign_in_image: {
      alt: (t) => t("admin.settings.sign_in_image.current"),
      current: <Message message="admin.settings.sign_in_image.current" />,
      deleteDescription: (
        <Message message="admin.settings.sign_in_image.delete_description" />
      ),
      deleteTitle: (
        <Message message="admin.settings.sign_in_image.delete_title" />
      ),
      description: (
        <Message message="admin.settings.sign_in_image.description" />
      ),
      file: <Message message="admin.settings.sign_in_image.file" />,
      fileDescription: (
        <Message message="admin.settings.sign_in_image.file_description" />
      ),
      submit: <Message message="admin.settings.sign_in_image.submit" />,
      title: <Message message="admin.settings.sign_in_image.title" />,
      unset: <Message message="admin.settings.sign_in_image.unset" />,
      previewClassName: cn("h-40 w-auto max-w-full"),
      previewHeight: 160,
    },
  };

interface TenantBrandingImageFormProps {
  image: TenantBrandingImage | null;
  kind: TenantBrandingImageKind;
  tenantId: string;
}

/**
 * Uploads and deletes one image of the theme. Both post to one Action, told
 * apart by `intent`, and a save redraws the card from the stored image.
 *
 * The whole stored image is previewed at its own aspect ratio. The site crops
 * the sign-in image to fit its panel, and which part survives depends on the
 * window, so the card does not pretend to know the crop.
 */
export const TenantBrandingImageForm = async ({
  image,
  kind,
  tenantId,
}: TenantBrandingImageFormProps) => {
  const t = await getMessages();
  const card = BRANDING_IMAGE_CARDS[kind];
  const formId = `tenant-branding-image-${kind}`;
  const preview = tenantBrandingVariant(image);

  const previewScale =
    preview && card.previewHeight ? card.previewHeight / preview.height : 1;

  return (
    <ConsoleSection.Root>
      <ConsoleSection.Header>
        <ConsoleSection.Heading>
          <ConsoleSection.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-24" />}>
              {card.title}
            </Suspense>
          </ConsoleSection.Title>
          <ConsoleSection.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
              {card.description}
            </Suspense>
          </ConsoleSection.Description>
        </ConsoleSection.Heading>
      </ConsoleSection.Header>

      <ActionForm.Root
        action={updateTenantBrandingImageAction}
        className="grid gap-5"
        id={formId}
      >
        <input name="tenant_id" type="hidden" value={tenantId} />
        <input name="kind" type="hidden" value={kind} />

        <Field.Root>
          <Field.Label>
            <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
              {card.current}
            </Suspense>
          </Field.Label>
          <Field.Content>
            {preview ? (
              <Image
                alt={card.alt(t)}
                className={cn(
                  "rounded-control border bg-card object-contain",
                  card.previewClassName
                )}
                height={Math.round(preview.height * previewScale)}
                src={preview.url}
                width={Math.max(1, Math.round(preview.width * previewScale))}
              />
            ) : (
              <p className="text-sm text-muted-foreground">
                <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
                  {card.unset}
                </Suspense>
              </p>
            )}
          </Field.Content>
        </Field.Root>

        <ActionForm.Fieldset>
          <Field.Root>
            <Field.Label>
              <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
                {card.file}
              </Suspense>
            </Field.Label>
            <Field.Content>
              <Input
                accept="image/jpeg,image/png,image/webp"
                name="image"
                type="file"
              />
              <Field.Description>
                <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
                  {card.fileDescription}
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
                        {card.deleteTitle}
                      </Suspense>
                    </ConfirmDialog.Title>
                    <ConfirmDialog.Description>
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-72" />}
                      >
                        {card.deleteDescription}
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
                        form={formId}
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
              <ActionForm.Idle>{card.submit}</ActionForm.Idle>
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
