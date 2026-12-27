"use client";

import * as ActionForm from "@publira/ui-components/action-form";
import { Button, buttonVariants } from "@publira/ui-components/button";
import * as Dialog from "@publira/ui-components/dialog";
import { FormMessageRegion } from "@publira/ui-components/form-message";
import * as PasswordInput from "@publira/ui-components/password-input";
import { cn } from "@publira/utils";
import type { ReactNode } from "react";

import { ClientMessage } from "#components/client-message";
import { LocaleField } from "#components/locale-field";
import { SETTINGS_RETURN_TO } from "#lib/settings-paths";
import { startSocialSignInAction } from "#lib/social-sign-in-actions";
import { useTenantId } from "#lib/use-tenant-id";

import * as PasskeyConfirmation from "./_components/passkey-confirmation";
import {
  deleteAccountAction,
  deleteAccountWithPasskeyAction,
} from "./_lib/actions";
import { beginPasskeyConfirmationAction } from "./_lib/passkey-confirmation-actions";

interface DeleteAccountModalProps {
  /** Whether the site can send the reader to Apple to confirm. */
  canConfirmWithApple: boolean;
  canConfirmWithGoogle: boolean;
  canConfirmWithMicrosoft: boolean;
  /** Whether the account holds a passkey to confirm with. */
  canConfirmWithPasskey: boolean;
  /** What deleting the account takes from the reader, shown under the title. */
  children: ReactNode;
  /**
   * False for an account a provider sign-in created, which confirms with a
   * passkey or a fresh sign-in to a linked provider instead of a password.
   */
  hasPassword: boolean;
}

const CancelButton = () => (
  <Dialog.Close render={<Button type="button" variant="outline" />}>
    <ClientMessage message="storefront.settings.cancel" />
  </Dialog.Close>
);

const ProviderConfirmFields = ({
  provider,
  tenantId,
}: {
  provider: string;
  tenantId: string;
}) => (
  <>
    <LocaleField />
    <input name="tenantId" type="hidden" value={tenantId} />
    <input name="intent" type="hidden" value="delete" />
    <input name="provider" type="hidden" value={provider} />
    <input name="returnTo" type="hidden" value={SETTINGS_RETURN_TO} />
  </>
);

export const DeleteAccountModal = ({
  canConfirmWithApple,
  canConfirmWithGoogle,
  canConfirmWithMicrosoft,
  canConfirmWithPasskey,
  children,
  hasPassword,
}: DeleteAccountModalProps) => {
  const tenantId = useTenantId();

  return (
    <Dialog.Root>
      <Dialog.Trigger render={<Button type="button" variant="destructive" />}>
        <ClientMessage message="storefront.settings.delete_open" />
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop />
        <Dialog.Viewport>
          <Dialog.Popup className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
            <Dialog.Title className="text-lg font-semibold text-destructive">
              <ClientMessage message="storefront.settings.delete_confirm_title" />
            </Dialog.Title>
            {children}
            <Dialog.Description className="mt-4 text-sm text-muted-foreground">
              {hasPassword ? (
                <ClientMessage message="storefront.settings.delete_confirm_description" />
              ) : null}
              {!hasPassword && canConfirmWithPasskey ? (
                <ClientMessage message="storefront.settings.delete_confirm_with_passkey" />
              ) : null}
              {hasPassword || canConfirmWithPasskey ? null : (
                <ClientMessage message="storefront.settings.delete_confirm_with_provider" />
              )}
            </Dialog.Description>

            {hasPassword ? (
              <ActionForm.Root
                action={deleteAccountAction}
                className="mt-5 grid gap-4"
              >
                {({ state }) => (
                  <>
                    <LocaleField />
                    <input name="tenantId" type="hidden" value={tenantId} />

                    <div className="space-y-2">
                      <label
                        htmlFor="deletePassword"
                        className="text-sm font-medium"
                      >
                        <ClientMessage message="storefront.settings.current_password_label" />
                      </label>
                      <PasswordInput.Root>
                        <PasswordInput.Control
                          autoComplete="current-password"
                          id="deletePassword"
                          name="password"
                          placeholder="********"
                          required
                        />
                        <PasswordInput.Toggle>
                          <ClientMessage message="storefront.common.show_password" />
                        </PasswordInput.Toggle>
                      </PasswordInput.Root>
                    </div>

                    <FormMessageRegion variant="destructive">
                      {state?.message}
                    </FormMessageRegion>

                    <Dialog.Footer>
                      <CancelButton />
                      <ActionForm.Submit variant="destructive">
                        <ClientMessage message="storefront.settings.delete_submit" />
                      </ActionForm.Submit>
                    </Dialog.Footer>
                  </>
                )}
              </ActionForm.Root>
            ) : (
              <div className="mt-5 space-y-3">
                {canConfirmWithPasskey ? (
                  <form className="space-y-3">
                    <LocaleField />
                    <input name="tenantId" type="hidden" value={tenantId} />
                    <input
                      name="returnTo"
                      type="hidden"
                      value={SETTINGS_RETURN_TO}
                    />
                    <PasskeyConfirmation.Root
                      begin={beginPasskeyConfirmationAction}
                      confirm={deleteAccountWithPasskeyAction}
                    >
                      <PasskeyConfirmation.Submit
                        className={cn(
                          buttonVariants({ variant: "outline" }),
                          "w-full"
                        )}
                      >
                        <ClientMessage message="storefront.settings.delete_with_passkey" />
                      </PasskeyConfirmation.Submit>
                      <PasskeyConfirmation.Message />
                    </PasskeyConfirmation.Root>
                  </form>
                ) : null}
                {canConfirmWithApple ? (
                  <form action={startSocialSignInAction}>
                    <ProviderConfirmFields
                      provider="apple"
                      tenantId={tenantId}
                    />
                    <Button className="w-full" type="submit" variant="outline">
                      <ClientMessage message="storefront.settings.delete_with_apple" />
                    </Button>
                  </form>
                ) : null}
                {canConfirmWithGoogle ? (
                  <form action={startSocialSignInAction}>
                    <ProviderConfirmFields
                      provider="google"
                      tenantId={tenantId}
                    />
                    <Button className="w-full" type="submit" variant="outline">
                      <ClientMessage message="storefront.settings.delete_with_google" />
                    </Button>
                  </form>
                ) : null}
                {canConfirmWithMicrosoft ? (
                  <form action={startSocialSignInAction}>
                    <ProviderConfirmFields
                      provider="microsoft"
                      tenantId={tenantId}
                    />
                    <Button className="w-full" type="submit" variant="outline">
                      <ClientMessage message="storefront.settings.delete_with_microsoft" />
                    </Button>
                  </form>
                ) : null}
                {canConfirmWithApple ||
                canConfirmWithGoogle ||
                canConfirmWithMicrosoft ||
                canConfirmWithPasskey ? null : (
                  <p className="text-sm text-muted-foreground">
                    <ClientMessage message="storefront.settings.delete_no_provider" />
                  </p>
                )}
                <Dialog.Footer>
                  <CancelButton />
                </Dialog.Footer>
              </div>
            )}
          </Dialog.Popup>
        </Dialog.Viewport>
      </Dialog.Portal>
    </Dialog.Root>
  );
};
