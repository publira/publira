import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import { Button } from "@publira/ui-components/button";
import * as ConfirmDialog from "@publira/ui-components/confirm-dialog";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import { SettledToast } from "#components/settled-toast";
import type { VolumeItem } from "#lib/volume";

import { VolumeStatusChip } from "../../_components/volume-status";
import { publishVolumeAction } from "../../_lib/actions";

const FORM_ID = "volume-sale-form";

interface VolumeSaleFormProps {
  seriesId: string;
  tenantId: string;
  volume: VolumeItem;
}

/**
 * Whether the volume is on sale, and the one control that flips it. A volume
 * holding no episodes cannot go on sale, so the control is closed until it
 * holds one. No episode can be taken out of a volume that has been on sale, so
 * the first sale asks for confirmation.
 */
export const VolumeSaleForm = ({
  seriesId,
  tenantId,
  volume,
}: VolumeSaleFormProps) => {
  const isEmpty = volume.episodeIds.length === 0;
  const hasBeenOnSale = volume.publishedAt.length > 0;

  return (
    <ConsoleSection.Root>
      <ConsoleSection.Header>
        <ConsoleSection.Heading>
          <ConsoleSection.Title>
            <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
              <Message message="admin.series.volumes.sale.title" />
            </Suspense>
          </ConsoleSection.Title>
          <ConsoleSection.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
              <Message message="admin.series.volumes.sale.description" />
            </Suspense>
          </ConsoleSection.Description>
        </ConsoleSection.Heading>
      </ConsoleSection.Header>
      <ActionForm.Root
        action={publishVolumeAction}
        className="grid gap-4"
        id={FORM_ID}
        showSuccess={false}
      >
        <SettledToast />
        <input name="tenant_id" type="hidden" value={tenantId} />
        <input name="series_id" type="hidden" value={seriesId} />
        <input name="volume_id" type="hidden" value={volume.id} />
        <input
          name="published"
          type="hidden"
          value={volume.published ? "0" : "1"}
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="grid gap-1">
            <div>
              <VolumeStatusChip published={volume.published} />
            </div>
            {!volume.published && isEmpty ? (
              <p className="text-sm text-muted-foreground">
                <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
                  <Message message="admin.series.volumes.sale.no_episodes" />
                </Suspense>
              </p>
            ) : null}
          </div>
          {hasBeenOnSale ? (
            <Suspense fallback={<SkeletonButton className="w-32" />}>
              <ActionForm.Submit
                disabled={!volume.published && isEmpty}
                variant={volume.published ? "outline" : "default"}
              >
                <ActionForm.Idle>
                  {volume.published ? (
                    <Message message="admin.series.volumes.sale.unpublish" />
                  ) : (
                    <Message message="admin.series.volumes.sale.publish" />
                  )}
                </ActionForm.Idle>
                <ActionForm.Pending>
                  <Message message="admin.series.volumes.form.submitting" />
                </ActionForm.Pending>
              </ActionForm.Submit>
            </Suspense>
          ) : (
            <ActionForm.Fieldset>
              <ConfirmDialog.Root>
                <Suspense fallback={<SkeletonButton className="w-32" />}>
                  <ConfirmDialog.Trigger
                    disabled={isEmpty}
                    render={<Button type="button" />}
                  >
                    <ActionForm.Idle>
                      <Message message="admin.series.volumes.sale.publish" />
                    </ActionForm.Idle>
                    <ActionForm.Pending>
                      <Message message="admin.series.volumes.form.submitting" />
                    </ActionForm.Pending>
                  </ConfirmDialog.Trigger>
                </Suspense>
                <ConfirmDialog.Content>
                  <ConfirmDialog.Header>
                    <ConfirmDialog.Title>
                      <Suspense
                        fallback={<SkeletonLine className="h-5 w-48" />}
                      >
                        <Message message="admin.series.volumes.sale.confirm_title" />
                      </Suspense>
                    </ConfirmDialog.Title>
                    <ConfirmDialog.Description>
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-72" />}
                      >
                        <Message message="admin.series.volumes.sale.confirm_description" />
                      </Suspense>
                    </ConfirmDialog.Description>
                  </ConfirmDialog.Header>
                  <ConfirmDialog.Footer>
                    <Suspense fallback={<SkeletonButton className="w-20" />}>
                      <ConfirmDialog.Cancel>
                        <Message message="admin.common.cancel" />
                      </ConfirmDialog.Cancel>
                    </Suspense>
                    <Suspense fallback={<SkeletonButton className="w-32" />}>
                      <ConfirmDialog.Action form={FORM_ID} variant="default">
                        <Message message="admin.series.volumes.sale.publish" />
                      </ConfirmDialog.Action>
                    </Suspense>
                  </ConfirmDialog.Footer>
                </ConfirmDialog.Content>
              </ConfirmDialog.Root>
            </ActionForm.Fieldset>
          )}
        </div>
      </ActionForm.Root>
    </ConsoleSection.Root>
  );
};
