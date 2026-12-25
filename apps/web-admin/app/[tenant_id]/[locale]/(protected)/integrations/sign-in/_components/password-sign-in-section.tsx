import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import { StatusChip } from "@publira/ui-components/badge";
import { Button } from "@publira/ui-components/button";
import * as ConfirmDialog from "@publira/ui-components/confirm-dialog";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import * as Reauthentication from "#components/reauthentication";

import { setConsolePasswordSignInAction } from "../_lib/console-client-actions";
import * as DangerConfirmButton from "./danger-confirm-button";

/** Turns the password sign-in off once the operator confirms. */
const TurnOff = ({
  revision,
  tenantId,
}: {
  revision: bigint;
  tenantId: string;
}) => (
  <DangerConfirmButton.Root action={setConsolePasswordSignInAction}>
    <Reauthentication.Request />
    <input name="tenant_id" type="hidden" value={tenantId} />
    <input name="password_sign_in" type="hidden" value="off" />
    <input name="revision" type="hidden" value={String(revision)} />
    <Suspense fallback={<SkeletonButton className="w-24" />}>
      <DangerConfirmButton.Trigger>
        <Message message="admin.settings.console_sign_in.password.turn_off" />
      </DangerConfirmButton.Trigger>
    </Suspense>
    <ConfirmDialog.Content>
      <ConfirmDialog.Header>
        <ConfirmDialog.Title>
          <Suspense fallback={<SkeletonLine className="h-6 w-48" />}>
            <Message message="admin.settings.console_sign_in.password.turn_off_title" />
          </Suspense>
        </ConfirmDialog.Title>
        <ConfirmDialog.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message message="admin.settings.console_sign_in.password.turn_off_description" />
          </Suspense>
        </ConfirmDialog.Description>
      </ConfirmDialog.Header>
      <ConfirmDialog.Footer>
        <Suspense fallback={<SkeletonButton className="w-20" />}>
          <ConfirmDialog.Cancel>
            <Message message="admin.common.cancel" />
          </ConfirmDialog.Cancel>
          <DangerConfirmButton.Action>
            <Message message="admin.settings.console_sign_in.password.turn_off" />
          </DangerConfirmButton.Action>
        </Suspense>
      </ConfirmDialog.Footer>
    </ConfirmDialog.Content>
  </DangerConfirmButton.Root>
);

/** Stands in for {@link TurnOff} while the console has no client, saying why. */
const TurnOffNeedsClient = () => (
  <div className="flex flex-wrap items-center justify-end gap-3">
    <p className="text-sm text-muted-foreground">
      <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
        <Message message="admin.settings.console_sign_in.password.client_required" />
      </Suspense>
    </p>
    <Suspense fallback={<SkeletonButton className="w-24" />}>
      <Button disabled type="button" variant="destructive">
        <Message message="admin.settings.console_sign_in.password.turn_off" />
      </Button>
    </Suspense>
  </div>
);

const TurnOn = ({
  revision,
  tenantId,
}: {
  revision: bigint;
  tenantId: string;
}) => (
  <ActionForm.Root
    action={setConsolePasswordSignInAction}
    className="grid justify-items-end gap-2"
  >
    <Reauthentication.Request />
    <input name="tenant_id" type="hidden" value={tenantId} />
    <input name="password_sign_in" type="hidden" value="on" />
    <input name="revision" type="hidden" value={String(revision)} />
    <Suspense fallback={<SkeletonButton className="w-24" />}>
      <ActionForm.Submit>
        <Message message="admin.settings.console_sign_in.password.turn_on" />
      </ActionForm.Submit>
    </Suspense>
  </ActionForm.Root>
);

/**
 * Whether members can sign in to the console with a password, and the way to
 * change it. `hasClient` is whether the console has a client to sign them in
 * with instead, its own or the readers'.
 */
export const PasswordSignInSection = ({
  disabled,
  hasClient,
  revision,
  tenantId,
}: {
  disabled: boolean;
  hasClient: boolean;
  revision: bigint;
  tenantId: string;
}) => (
  <ConsoleSection.Root>
    <ConsoleSection.Header>
      <ConsoleSection.Heading>
        <ConsoleSection.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-36" />}>
            <Message message="admin.settings.console_sign_in.password.title" />
          </Suspense>
        </ConsoleSection.Title>
        <ConsoleSection.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="admin.settings.console_sign_in.password.description" />
          </Suspense>
        </ConsoleSection.Description>
      </ConsoleSection.Heading>
      <Suspense fallback={<SkeletonLine className="h-5 w-10" />}>
        <StatusChip status={disabled ? "muted" : "success"}>
          {disabled ? (
            <Message message="admin.settings.console_sign_in.password.off" />
          ) : (
            <Message message="admin.settings.console_sign_in.password.on" />
          )}
        </StatusChip>
      </Suspense>
    </ConsoleSection.Header>
    {disabled ? <TurnOn revision={revision} tenantId={tenantId} /> : null}
    {!disabled && hasClient ? (
      <div className="flex justify-end">
        <TurnOff revision={revision} tenantId={tenantId} />
      </div>
    ) : null}
    {disabled || hasClient ? null : <TurnOffNeedsClient />}
  </ConsoleSection.Root>
);
