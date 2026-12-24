"use client";

import * as ActionForm from "@publira/ui-components/action-form";

import { ClientMessage } from "#components/client-message";
import { SIGN_IN_PROVIDER_NAMES } from "#lib/sign-in-provider";
import type { SignInProvider } from "#lib/sign-in-provider";

/**
 * The linked providers an operator can sign in to again in place of what
 * `OperatorProofFields` asks for. Each sends the surrounding form's fields to
 * `formAction` with the provider as `provider`, and leaves the console.
 */
export const OperatorProofProviders = ({
  formAction,
  providers,
}: {
  formAction: (formData: FormData) => Promise<void>;
  providers: readonly SignInProvider[];
}) =>
  providers.length > 0 ? (
    <div className="grid gap-2">
      {providers.map((provider) => (
        <ActionForm.Submit
          className="w-full"
          formAction={formAction}
          key={provider}
          name="provider"
          value={provider}
          variant="outline"
        >
          <ClientMessage
            message="platform.auth.providers.continue"
            values={{ provider: SIGN_IN_PROVIDER_NAMES[provider] }}
          />
        </ActionForm.Submit>
      ))}
    </div>
  ) : null;
