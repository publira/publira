import * as ActionForm from "@publira/ui-components/action-form";
import { Button } from "@publira/ui-components/button";
import * as Field from "@publira/ui-components/field";
import * as PasswordInput from "@publira/ui-components/password-input";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { ContinueWithProvider } from "#components/continue-with-provider";
import { Message } from "#components/message";
import { SIGN_IN_PROVIDER_NAMES } from "#lib/sign-in-provider";
import type { ConsoleSignInProvider } from "#lib/sign-in-provider";

import {
  cancelLinkAction,
  linkIdentityAction,
  startLinkConfirmAction,
} from "../_lib/identity-actions";
import { MfaConfirmationField } from "./mfa-confirmation-field";
import type { MfaConfirmationFactors } from "./mfa-confirmation-field";
import { MfaConfirmedForm } from "./mfa-confirmed-form";

const LinkAccountDescription = ({
  email,
  provider,
}: {
  email: string;
  provider: ConsoleSignInProvider;
}) => {
  const values = { provider: SIGN_IN_PROVIDER_NAMES[provider] };

  return email ? (
    <Message
      message="admin.settings.linked.link_description"
      values={{ ...values, email }}
    />
  ) : (
    <Message
      message="admin.settings.linked.link_description_no_email"
      values={values}
    />
  );
};

const ConfirmationHelp = ({ factors }: { factors: MfaConfirmationFactors }) => {
  if (factors.authenticator && factors.passkey) {
    return (
      <Message message="admin.settings.linked.confirmation_help_totp_or_passkey" />
    );
  }

  return factors.authenticator ? (
    <Message message="admin.settings.linked.confirmation_help_totp" />
  ) : (
    <Message message="admin.settings.linked.confirmation_help_passkey" />
  );
};

/** The password, with the second factor beside it where the account holds one. */
const LinkWithPasswordForm = ({
  factors,
  target,
  tenantId,
}: {
  factors: MfaConfirmationFactors;
  target: ConsoleSignInProvider;
  tenantId: string;
}) => (
  <MfaConfirmedForm action={linkIdentityAction} className="grid gap-4">
    <input name="tenant_id" type="hidden" value={tenantId} />
    <input name="target" type="hidden" value={target} />
    <ActionForm.Fieldset>
      <Field.Root>
        <Field.Label required>
          <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
            <Message message="admin.reauthentication.password_label" />
          </Suspense>
        </Field.Label>
        <Field.Content>
          <PasswordInput.Root>
            <PasswordInput.Control
              autoComplete="current-password"
              name="password"
              required
            />
            <Suspense fallback={null}>
              <PasswordInput.Toggle>
                <Message message="admin.common.show_password" />
              </PasswordInput.Toggle>
            </Suspense>
          </PasswordInput.Root>
          <ActionForm.FieldError name="password" />
        </Field.Content>
      </Field.Root>
    </ActionForm.Fieldset>
    <MfaConfirmationField factors={factors}>
      <ConfirmationHelp factors={factors} />
    </MfaConfirmationField>
    <div className="flex justify-end">
      <Suspense fallback={<SkeletonButton className="w-24" />}>
        <ActionForm.Submit>
          <Message message="admin.settings.linked.link" />
        </ActionForm.Submit>
      </Suspense>
    </div>
  </MfaConfirmedForm>
);

/**
 * Asks the operator for what signing in again would take before the account
 * they have just signed in to at `target` is linked. Until then nothing has
 * changed.
 */
export const LinkAccountForm = ({
  email,
  factors,
  hasPassword,
  providers,
  target,
  tenantId,
}: {
  email: string;
  factors: MfaConfirmationFactors;
  hasPassword: boolean;
  /** The linked providers a sign-in to which is proof enough. */
  providers: readonly ConsoleSignInProvider[];
  target: ConsoleSignInProvider;
  tenantId: string;
}) => (
  <div className="grid gap-4 border border-border p-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="grid gap-1">
        <h3 className="text-sm font-medium text-foreground">
          <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
            <Message
              message="admin.settings.linked.link_title"
              values={{ provider: SIGN_IN_PROVIDER_NAMES[target] }}
            />
          </Suspense>
        </h3>
        <p className="text-sm text-muted-foreground">
          <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
            <LinkAccountDescription email={email} provider={target} />
          </Suspense>
        </p>
      </div>
      <form action={cancelLinkAction}>
        <Suspense fallback={<SkeletonButton className="w-20" />}>
          <Button type="submit" variant="outline">
            <Message message="admin.common.cancel" />
          </Button>
        </Suspense>
      </form>
    </div>
    {hasPassword ? (
      <LinkWithPasswordForm
        factors={factors}
        target={target}
        tenantId={tenantId}
      />
    ) : null}
    {providers.map((provider) => (
      <ContinueWithProvider
        action={startLinkConfirmAction}
        key={provider}
        provider={provider}
      >
        <input name="tenant_id" type="hidden" value={tenantId} />
      </ContinueWithProvider>
    ))}
    {hasPassword || providers.length > 0 ? null : (
      <p className="text-sm text-muted-foreground">
        <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
          <Message message="admin.reauthentication.no_proof" />
        </Suspense>
      </p>
    )}
  </div>
);
