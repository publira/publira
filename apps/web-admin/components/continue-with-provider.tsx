import { Button } from "@publira/ui-components/button";
import { SkeletonButton } from "@publira/ui-components/skeleton";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { Message } from "#components/message";
import { SIGN_IN_PROVIDER_NAMES } from "#lib/sign-in-provider";
import type { ConsoleSignInProvider } from "#lib/sign-in-provider";

/**
 * The button that sends an operator to a provider, as a form of its own:
 * `action` reads the provider from `provider`, beside the hidden inputs given
 * as `children`. The provider is named as text, since its mark is not the
 * project's to ship.
 */
export const ContinueWithProvider = ({
  action,
  children,
  provider,
}: {
  action: (formData: FormData) => Promise<void>;
  children?: ReactNode;
  provider: ConsoleSignInProvider;
}) => (
  <form action={action}>
    <input name="provider" type="hidden" value={provider} />
    {children}
    <Suspense fallback={<SkeletonButton className="w-full" />}>
      <Button className="w-full" type="submit" variant="outline">
        <Message
          message="admin.auth.providers.continue"
          values={{ provider: SIGN_IN_PROVIDER_NAMES[provider] }}
        />
      </Button>
    </Suspense>
  </form>
);
