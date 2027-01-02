import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import { StatusChip } from "@publira/ui-components/badge";
import { Button } from "@publira/ui-components/button";
import * as ConfirmDialog from "@publira/ui-components/confirm-dialog";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import * as DangerConfirmButton from "#components/danger-confirm-button";
import { Message } from "#components/message";
import * as Reauthentication from "#components/reauthentication";
import type { PlatformSignInSettings } from "#lib/sign-in-settings";

import { setProviderMfaAction } from "../_lib/actions";

/** Leaves the second factor to the providers once the operator confirms. */
const TurnOn = ({ revision }: { revision: bigint }) => (
  <DangerConfirmButton.Root action={setProviderMfaAction}>
    <Reauthentication.Request />
    <input name="provider_mfa" type="hidden" value="on" />
    <input name="revision" type="hidden" value={String(revision)} />
    <Suspense fallback={<SkeletonButton className="w-24" />}>
      <DangerConfirmButton.Trigger>
        <Message message="platform.sign_in.provider_mfa.turn_on" />
      </DangerConfirmButton.Trigger>
    </Suspense>
    <ConfirmDialog.Content>
      <ConfirmDialog.Header>
        <ConfirmDialog.Title>
          <Suspense fallback={<SkeletonLine className="h-6 w-48" />}>
            <Message message="platform.sign_in.provider_mfa.turn_on_title" />
          </Suspense>
        </ConfirmDialog.Title>
        <ConfirmDialog.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message message="platform.sign_in.provider_mfa.turn_on_description" />
          </Suspense>
        </ConfirmDialog.Description>
      </ConfirmDialog.Header>
      <ConfirmDialog.Footer>
        <Suspense fallback={<SkeletonButton className="w-20" />}>
          <ConfirmDialog.Cancel>
            <Message message="platform.common.cancel" />
          </ConfirmDialog.Cancel>
          <DangerConfirmButton.Action>
            <Message message="platform.sign_in.provider_mfa.turn_on" />
          </DangerConfirmButton.Action>
        </Suspense>
      </ConfirmDialog.Footer>
    </ConfirmDialog.Content>
  </DangerConfirmButton.Root>
);

/** Stands in for {@link TurnOn} while no client is registered, saying why. */
const TurnOnNeedsClient = () => (
  <div className="flex flex-wrap items-center justify-end gap-3">
    <p className="text-sm text-muted-foreground">
      <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
        <Message message="platform.sign_in.provider_mfa.errors.client_required" />
      </Suspense>
    </p>
    <Suspense fallback={<SkeletonButton className="w-24" />}>
      <Button disabled type="button" variant="destructive">
        <Message message="platform.sign_in.provider_mfa.turn_on" />
      </Button>
    </Suspense>
  </div>
);

const TurnOff = ({ revision }: { revision: bigint }) => (
  <ActionForm.Root
    action={setProviderMfaAction}
    className="grid justify-items-end gap-2"
  >
    <Reauthentication.Request />
    <input name="provider_mfa" type="hidden" value="off" />
    <input name="revision" type="hidden" value={String(revision)} />
    <Suspense fallback={<SkeletonButton className="w-24" />}>
      <ActionForm.Submit>
        <Message message="platform.sign_in.provider_mfa.turn_off" />
      </ActionForm.Submit>
    </Suspense>
  </ActionForm.Root>
);

/**
 * Whether the console leaves the second factor to Google and Microsoft, and the
 * way to change it.
 */
export const ProviderMfaSection = ({
  settings,
}: {
  settings: PlatformSignInSettings;
}) => {
  const { providerMfaAccepted, revision } = settings;

  const hasClient = Boolean(
    settings.googleClientId || settings.microsoftClientId
  );

  return (
    <ConsoleSection.Root>
      <ConsoleSection.Header>
        <ConsoleSection.Heading>
          <ConsoleSection.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-36" />}>
              <Message message="platform.sign_in.provider_mfa.title" />
            </Suspense>
          </ConsoleSection.Title>
          <ConsoleSection.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
              <Message message="platform.sign_in.provider_mfa.description" />
            </Suspense>
          </ConsoleSection.Description>
        </ConsoleSection.Heading>
        <Suspense fallback={<SkeletonLine className="h-5 w-10" />}>
          <StatusChip status={providerMfaAccepted ? "success" : "muted"}>
            {providerMfaAccepted ? (
              <Message message="platform.sign_in.provider_mfa.on" />
            ) : (
              <Message message="platform.sign_in.provider_mfa.off" />
            )}
          </StatusChip>
        </Suspense>
      </ConsoleSection.Header>
      {providerMfaAccepted ? <TurnOff revision={revision} /> : null}
      {!providerMfaAccepted && hasClient ? (
        <div className="flex justify-end">
          <TurnOn revision={revision} />
        </div>
      ) : null}
      {providerMfaAccepted || hasClient ? null : <TurnOnNeedsClient />}
    </ConsoleSection.Root>
  );
};
