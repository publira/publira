import * as ActionForm from "@publira/ui-components/action-form";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import { OperatorProofFields } from "#components/operator-proof-fields";
import { OperatorProofForm } from "#components/operator-proof-form";
import { OperatorProofPasskey } from "#components/operator-proof-passkey";
import { OperatorProofProviders } from "#components/operator-proof-providers";
import type { OperatorProofOptions } from "#lib/operator-proof";
import { SIGN_IN_PROVIDER_NAMES } from "#lib/sign-in-provider";
import type { SignInProvider } from "#lib/sign-in-provider";

import {
  cancelLinkAction,
  linkIdentityAction,
  startLinkConfirmAction,
} from "../_lib/identity-actions";

const LinkAccountDescription = ({
  email,
  provider,
}: {
  email: string;
  provider: SignInProvider;
}) => {
  const values = { provider: SIGN_IN_PROVIDER_NAMES[provider] };

  return email ? (
    <Message
      message="platform.settings.linked.link_description"
      values={{ ...values, email }}
    />
  ) : (
    <Message
      message="platform.settings.linked.link_description_no_email"
      values={values}
    />
  );
};

/**
 * Asks the operator to prove it is them before the account they have just
 * signed in to at `provider` is linked. Until then nothing has changed.
 */
export const LinkAccountForm = ({
  email,
  proof,
  provider,
}: {
  email: string;
  proof: OperatorProofOptions;
  provider: SignInProvider;
}) => (
  <OperatorProofForm
    action={linkIdentityAction}
    className="grid gap-4 border border-border p-4"
  >
    <div className="grid gap-1">
      <h3 className="text-sm font-medium text-foreground">
        <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
          <Message
            message="platform.settings.linked.link_title"
            values={{ provider: SIGN_IN_PROVIDER_NAMES[provider] }}
          />
        </Suspense>
      </h3>
      <p className="text-sm text-muted-foreground">
        <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
          <LinkAccountDescription email={email} provider={provider} />
        </Suspense>
      </p>
    </div>
    <input name="target" type="hidden" value={provider} />
    <ActionForm.Fieldset className="grid gap-4">
      <OperatorProofFields {...proof} />
    </ActionForm.Fieldset>
    {proof.passkey ? <OperatorProofPasskey /> : null}
    <OperatorProofProviders
      formAction={startLinkConfirmAction}
      providers={proof.providers}
    />
    <div className="flex justify-end gap-2">
      <Suspense fallback={<SkeletonButton className="w-20" />}>
        <ActionForm.Submit formAction={cancelLinkAction} variant="outline">
          <Message message="platform.common.cancel" />
        </ActionForm.Submit>
      </Suspense>
      {proof.password || proof.authenticator ? (
        <Suspense fallback={<SkeletonButton className="w-24" />}>
          <ActionForm.Submit>
            <Message message="platform.settings.linked.link" />
          </ActionForm.Submit>
        </Suspense>
      ) : null}
    </div>
  </OperatorProofForm>
);
