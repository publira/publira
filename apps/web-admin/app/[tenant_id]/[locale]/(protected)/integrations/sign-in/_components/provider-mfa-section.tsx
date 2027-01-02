import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import { StatusChip } from "@publira/ui-components/badge";
import { Button } from "@publira/ui-components/button";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import * as ConfirmButton from "#components/confirm-button";
import { Message } from "#components/message";
import * as Reauthentication from "#components/reauthentication";

import { setConsoleProviderMfaAction } from "../_lib/console-client-actions";

/** Leaves the second factor to the providers once the operator confirms. */
const TurnOn = ({
  revision,
  tenantId,
}: {
  revision: bigint;
  tenantId: string;
}) => (
  <ConfirmButton.Root
    action={setConsoleProviderMfaAction}
    className="max-w-sm justify-items-end gap-2"
  >
    <Reauthentication.Request />
    <input name="tenant_id" type="hidden" value={tenantId} />
    <input name="provider_mfa" type="hidden" value="on" />
    <input name="revision" type="hidden" value={String(revision)} />
    <Suspense fallback={<SkeletonButton className="w-24" />}>
      <ConfirmButton.Trigger>
        <Message message="admin.settings.console_sign_in.provider_mfa.turn_on" />
      </ConfirmButton.Trigger>
    </Suspense>
    <ConfirmButton.Content>
      <ConfirmButton.Header>
        <ConfirmButton.Title>
          <Suspense fallback={<SkeletonLine className="h-6 w-48" />}>
            <Message message="admin.settings.console_sign_in.provider_mfa.turn_on_title" />
          </Suspense>
        </ConfirmButton.Title>
        <ConfirmButton.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message message="admin.settings.console_sign_in.provider_mfa.turn_on_description" />
          </Suspense>
        </ConfirmButton.Description>
      </ConfirmButton.Header>
      <ConfirmButton.Footer>
        <Suspense fallback={<SkeletonButton className="w-20" />}>
          <ConfirmButton.Action>
            <Message message="admin.settings.console_sign_in.provider_mfa.turn_on" />
          </ConfirmButton.Action>
        </Suspense>
      </ConfirmButton.Footer>
    </ConfirmButton.Content>
  </ConfirmButton.Root>
);

/** Stands in for {@link TurnOn} while the console has no client of its own, saying why. */
const TurnOnNeedsClient = () => (
  <div className="flex flex-wrap items-center justify-end gap-3">
    <p className="text-sm text-muted-foreground">
      <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
        <Message message="admin.settings.console_sign_in.provider_mfa.errors.client_required" />
      </Suspense>
    </p>
    <Suspense fallback={<SkeletonButton className="w-24" />}>
      <Button disabled type="button" variant="destructive">
        <Message message="admin.settings.console_sign_in.provider_mfa.turn_on" />
      </Button>
    </Suspense>
  </div>
);

const TurnOff = ({
  revision,
  tenantId,
}: {
  revision: bigint;
  tenantId: string;
}) => (
  <ActionForm.Root
    action={setConsoleProviderMfaAction}
    className="grid justify-items-end gap-2"
  >
    <Reauthentication.Request />
    <input name="tenant_id" type="hidden" value={tenantId} />
    <input name="provider_mfa" type="hidden" value="off" />
    <input name="revision" type="hidden" value={String(revision)} />
    <Suspense fallback={<SkeletonButton className="w-24" />}>
      <ActionForm.Submit>
        <Message message="admin.settings.console_sign_in.provider_mfa.turn_off" />
      </ActionForm.Submit>
    </Suspense>
  </ActionForm.Root>
);

/**
 * Whether the console leaves the second factor to Google and Microsoft, and
 * the way to change it. `hasOwnClient` is whether the console has a client of
 * its own: the readers' client admits any account, so nothing vouches for a
 * second factor there.
 */
export const ProviderMfaSection = ({
  accepted,
  hasOwnClient,
  revision,
  tenantId,
}: {
  accepted: boolean;
  hasOwnClient: boolean;
  revision: bigint;
  tenantId: string;
}) => (
  <ConsoleSection.Root>
    <ConsoleSection.Header>
      <ConsoleSection.Heading>
        <ConsoleSection.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-36" />}>
            <Message message="admin.settings.console_sign_in.provider_mfa.title" />
          </Suspense>
        </ConsoleSection.Title>
        <ConsoleSection.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="admin.settings.console_sign_in.provider_mfa.description" />
          </Suspense>
        </ConsoleSection.Description>
      </ConsoleSection.Heading>
      <Suspense fallback={<SkeletonLine className="h-5 w-10" />}>
        <StatusChip status={accepted ? "success" : "muted"}>
          {accepted ? (
            <Message message="admin.settings.console_sign_in.provider_mfa.on" />
          ) : (
            <Message message="admin.settings.console_sign_in.provider_mfa.off" />
          )}
        </StatusChip>
      </Suspense>
    </ConsoleSection.Header>
    {accepted ? <TurnOff revision={revision} tenantId={tenantId} /> : null}
    {!accepted && hasOwnClient ? (
      <div className="flex justify-end">
        <TurnOn revision={revision} tenantId={tenantId} />
      </div>
    ) : null}
    {accepted || hasOwnClient ? null : <TurnOnNeedsClient />}
  </ConsoleSection.Root>
);
