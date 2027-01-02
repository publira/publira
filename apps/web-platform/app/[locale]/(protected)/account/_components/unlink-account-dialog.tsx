"use client";

import * as ActionForm from "@publira/ui-components/action-form";
import { Button } from "@publira/ui-components/button";
import * as Dialog from "@publira/ui-components/dialog";

import { ClientMessage, useClientMessages } from "#components/client-message";
import { OperatorProofFields } from "#components/operator-proof-fields";
import { OperatorProofForm } from "#components/operator-proof-form";
import { OperatorProofPasskey } from "#components/operator-proof-passkey";
import { OperatorProofProviders } from "#components/operator-proof-providers";
import type { OperatorProofOptions } from "#lib/operator-proof";
import { SIGN_IN_PROVIDER_NAMES } from "#lib/sign-in-provider";
import type { SignInProvider } from "#lib/sign-in-provider";

import {
  startUnlinkAction,
  unlinkIdentityAction,
} from "../_lib/identity-actions";

/**
 * Asks the operator to prove it is them, then unlinks their account of
 * `target`. A sign-in to a linked provider leaves the console, whose callback
 * unlinks the account and comes back here.
 */
export const UnlinkAccountDialog = ({
  proof,
  target,
}: {
  proof: OperatorProofOptions;
  target: SignInProvider;
}) => {
  const t = useClientMessages();
  const values = { provider: SIGN_IN_PROVIDER_NAMES[target] };

  return (
    <Dialog.Root>
      <Dialog.Trigger
        render={
          <Button
            aria-label={t("platform.settings.linked.unlink_aria", values)}
            type="button"
            variant="outline"
          />
        }
      >
        <ClientMessage message="platform.settings.linked.unlink" />
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="z-50" />
        <Dialog.Viewport>
          <Dialog.Popup className="z-60 w-[min(92vw,28rem)]">
            <Dialog.Header>
              <Dialog.Title className="text-lg font-semibold">
                <ClientMessage
                  message="platform.settings.linked.unlink_title"
                  values={values}
                />
              </Dialog.Title>
              <Dialog.Description className="text-sm text-muted-foreground">
                <ClientMessage
                  message="platform.settings.linked.unlink_description"
                  values={values}
                />
              </Dialog.Description>
            </Dialog.Header>
            <OperatorProofForm
              action={unlinkIdentityAction}
              className="mt-4 grid gap-4"
            >
              <input name="target" type="hidden" value={target} />
              <ActionForm.Fieldset className="grid gap-4">
                <OperatorProofFields {...proof} />
              </ActionForm.Fieldset>
              {proof.passkey ? <OperatorProofPasskey /> : null}
              <OperatorProofProviders
                formAction={startUnlinkAction}
                providers={proof.providers}
              />
              <Dialog.Footer>
                <Dialog.Close
                  render={<Button type="button" variant="outline" />}
                >
                  <ClientMessage message="platform.common.cancel" />
                </Dialog.Close>
                {proof.password || proof.authenticator ? (
                  <ActionForm.Submit variant="destructiveFilled">
                    <ClientMessage message="platform.settings.linked.unlink" />
                  </ActionForm.Submit>
                ) : null}
              </Dialog.Footer>
            </OperatorProofForm>
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
