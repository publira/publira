import * as Field from "@publira/ui-components/field";
import * as ProviderCredential from "@publira/ui-components/provider-credential";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";

/**
 * A write-only secret a provider declares, inside its `ProviderCredential`: a
 * stored one shows only its hint until replaced, and one the provider does not
 * require can be removed.
 */
export const ProviderSecretControls = ({
  configured,
  required,
}: {
  /** Whether a value is stored, which offers going back to it. */
  configured: boolean;
  /** Whether the provider requires the field, which keeps it from removal. */
  required: boolean;
}) => (
  <>
    <ProviderCredential.While mode="keep">
      <div className="flex flex-wrap items-center gap-3">
        <ProviderCredential.Hint />
        <Suspense fallback={<SkeletonButton className="w-24" />}>
          <ProviderCredential.ModeButton mode="replace">
            <Message message="admin.settings.credentials.secret_change" />
          </ProviderCredential.ModeButton>
        </Suspense>
        {required ? null : (
          <Suspense fallback={<SkeletonButton className="w-24" />}>
            <ProviderCredential.ModeButton mode="clear">
              <Message message="admin.settings.credentials.secret_remove" />
            </ProviderCredential.ModeButton>
          </Suspense>
        )}
      </div>
    </ProviderCredential.While>
    <ProviderCredential.While mode="replace">
      <div className="flex flex-wrap items-center gap-3">
        <ProviderCredential.SecretInput />
        {configured ? (
          <Suspense fallback={<SkeletonButton className="w-36" />}>
            <ProviderCredential.ModeButton mode="keep">
              <Message message="admin.settings.credentials.secret_change_cancel" />
            </ProviderCredential.ModeButton>
          </Suspense>
        ) : null}
      </div>
    </ProviderCredential.While>
    <ProviderCredential.While mode="clear">
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm text-muted-foreground">
          <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
            <Message message="admin.settings.credentials.secret_removed" />
          </Suspense>
        </p>
        <Suspense fallback={<SkeletonButton className="w-36" />}>
          <ProviderCredential.ModeButton mode="keep">
            <Message message="admin.settings.credentials.secret_remove_cancel" />
          </ProviderCredential.ModeButton>
        </Suspense>
      </div>
    </ProviderCredential.While>
  </>
);

/** What a secret field says about how it is kept. */
export const ProviderSecretDescription = () => (
  <Field.Description>
    <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
      <Message message="admin.settings.credentials.secret_description" />
    </Suspense>
  </Field.Description>
);
