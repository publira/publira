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

import { setPasswordSignInAction } from "../_lib/actions";

/** Turns the password sign-in off once the operator confirms. */
const TurnOff = ({ revision }: { revision: bigint }) => (
  <DangerConfirmButton.Root action={setPasswordSignInAction}>
    <Reauthentication.Request />
    <input name="password_sign_in" type="hidden" value="off" />
    <input name="revision" type="hidden" value={String(revision)} />
    <Suspense fallback={<SkeletonButton className="w-24" />}>
      <DangerConfirmButton.Trigger>
        <Message message="platform.sign_in.password.turn_off" />
      </DangerConfirmButton.Trigger>
    </Suspense>
    <ConfirmDialog.Content>
      <ConfirmDialog.Header>
        <ConfirmDialog.Title>
          <Suspense fallback={<SkeletonLine className="h-6 w-48" />}>
            <Message message="platform.sign_in.password.turn_off_title" />
          </Suspense>
        </ConfirmDialog.Title>
        <ConfirmDialog.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message message="platform.sign_in.password.turn_off_description" />
          </Suspense>
        </ConfirmDialog.Description>
      </ConfirmDialog.Header>
      <ConfirmDialog.Footer>
        <Suspense fallback={<SkeletonButton className="w-20" />}>
          <ConfirmDialog.Cancel>
            <Message message="platform.common.cancel" />
          </ConfirmDialog.Cancel>
          <DangerConfirmButton.Action>
            <Message message="platform.sign_in.password.turn_off" />
          </DangerConfirmButton.Action>
        </Suspense>
      </ConfirmDialog.Footer>
    </ConfirmDialog.Content>
  </DangerConfirmButton.Root>
);

/** Stands in for {@link TurnOff} while no client is registered, saying why. */
const TurnOffNeedsClient = () => (
  <div className="flex flex-wrap items-center justify-end gap-3">
    <p className="text-sm text-muted-foreground">
      <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
        <Message message="platform.sign_in.password.errors.client_required" />
      </Suspense>
    </p>
    <Suspense fallback={<SkeletonButton className="w-24" />}>
      <Button disabled type="button" variant="destructive">
        <Message message="platform.sign_in.password.turn_off" />
      </Button>
    </Suspense>
  </div>
);

const TurnOn = ({ revision }: { revision: bigint }) => (
  <ActionForm.Root
    action={setPasswordSignInAction}
    className="grid justify-items-end gap-2"
  >
    <Reauthentication.Request />
    <input name="password_sign_in" type="hidden" value="on" />
    <input name="revision" type="hidden" value={String(revision)} />
    <Suspense fallback={<SkeletonButton className="w-24" />}>
      <ActionForm.Submit>
        <Message message="platform.sign_in.password.turn_on" />
      </ActionForm.Submit>
    </Suspense>
  </ActionForm.Root>
);

/** Whether operators can sign in with a password, and the way to change it. */
export const PasswordSignInSection = ({
  settings,
}: {
  settings: PlatformSignInSettings;
}) => {
  const { passwordSignInDisabled, revision } = settings;

  const hasClient = Boolean(
    settings.googleClientId || settings.microsoftClientId
  );

  return (
    <ConsoleSection.Root>
      <ConsoleSection.Header>
        <ConsoleSection.Heading>
          <ConsoleSection.Title>
            <Suspense fallback={<SkeletonLine className="h-5 w-36" />}>
              <Message message="platform.sign_in.password.title" />
            </Suspense>
          </ConsoleSection.Title>
          <ConsoleSection.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
              <Message message="platform.sign_in.password.description" />
            </Suspense>
          </ConsoleSection.Description>
        </ConsoleSection.Heading>
        <Suspense fallback={<SkeletonLine className="h-5 w-10" />}>
          <StatusChip status={passwordSignInDisabled ? "muted" : "success"}>
            {passwordSignInDisabled ? (
              <Message message="platform.sign_in.password.off" />
            ) : (
              <Message message="platform.sign_in.password.on" />
            )}
          </StatusChip>
        </Suspense>
      </ConsoleSection.Header>
      {passwordSignInDisabled ? <TurnOn revision={revision} /> : null}
      {!passwordSignInDisabled && hasClient ? (
        <div className="flex justify-end">
          <TurnOff revision={revision} />
        </div>
      ) : null}
      {passwordSignInDisabled || hasClient ? null : <TurnOffNeedsClient />}
    </ConsoleSection.Root>
  );
};
