import * as Field from "@publira/ui-components/field";
import * as ProviderEnabled from "@publira/ui-components/provider-enabled";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { Message } from "#components/message";
import * as SecretKey from "#components/secret-key";

/**
 * A provider's private key, inside its `ProviderEnabled`: a stored one shows
 * only its hint until it is replaced or removed, and a new one is a file or
 * pasted text. The caller writes the key's own label and description; how a
 * key is kept, replaced, and removed is worded here, the same for every key.
 */
const StoredKeyField = ({
  accept,
  children,
  configured,
  fieldError,
  hint,
  name,
}: {
  /** The file types the key is offered to be chosen from. */
  accept: string;
  children: ReactNode;
  /** Whether a key is stored, which offers going back to it. */
  configured: boolean;
  /** The key of `fieldErrors` the Action answers a refused key under. */
  fieldError: string;
  /** The stored key's mask, which is all it is ever shown as. */
  hint: string;
  name: string;
}) => (
  <SecretKey.Root
    accept={accept}
    configured={configured}
    fieldError={fieldError}
    hint={hint}
    name={name}
  >
    <Field.Root>{children}</Field.Root>
    <SecretKey.While mode="replace">
      <Field.Root>
        <Field.Label>
          <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
            <Message message="admin.settings.credentials.key_text" />
          </Suspense>
        </Field.Label>
        <Field.Content>
          <SecretKey.Text />
          <SecretKey.FieldError />
          {configured ? (
            <div>
              <Suspense fallback={<SkeletonButton className="w-32" />}>
                <SecretKey.ModeButton mode="keep">
                  <Message message="admin.settings.credentials.key_change_cancel" />
                </SecretKey.ModeButton>
              </Suspense>
            </div>
          ) : null}
        </Field.Content>
      </Field.Root>
    </SecretKey.While>
  </SecretKey.Root>
);

/** The key's name, marked required where a key is being entered. */
const StoredKeyFieldLabel = ({ children }: { children: ReactNode }) => (
  <>
    <SecretKey.While mode="keep">
      <Field.Label>{children}</Field.Label>
    </SecretKey.While>
    <SecretKey.While mode="replace">
      <ProviderEnabled.RequiredLabel>{children}</ProviderEnabled.RequiredLabel>
    </SecretKey.While>
    <SecretKey.While mode="clear">
      <Field.Label>{children}</Field.Label>
    </SecretKey.While>
  </>
);

/** The key's controls, with the caller's description below them. */
const StoredKeyFieldContent = ({ children }: { children: ReactNode }) => (
  <Field.Content>
    <SecretKey.While mode="keep">
      <div className="flex flex-wrap items-center gap-3">
        <SecretKey.Hint />
        <Suspense fallback={<SkeletonButton className="w-24" />}>
          <SecretKey.ModeButton mode="replace">
            <Message message="admin.settings.credentials.key_change" />
          </SecretKey.ModeButton>
        </Suspense>
        <Suspense fallback={<SkeletonButton className="w-24" />}>
          <SecretKey.ModeButton mode="clear">
            <Message message="admin.settings.credentials.key_clear" />
          </SecretKey.ModeButton>
        </Suspense>
      </div>
      <SecretKey.FieldError />
      {children}
    </SecretKey.While>
    <SecretKey.While mode="replace">
      <SecretKey.File />
      {children}
    </SecretKey.While>
    <SecretKey.While mode="clear">
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm text-foreground">
          <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
            <Message message="admin.settings.credentials.key_cleared" />
          </Suspense>
        </p>
        <Suspense fallback={<SkeletonButton className="w-32" />}>
          <SecretKey.ModeButton mode="keep">
            <Message message="admin.settings.credentials.key_clear_cancel" />
          </SecretKey.ModeButton>
        </Suspense>
      </div>
      <SecretKey.FieldError />
    </SecretKey.While>
  </Field.Content>
);

export {
  StoredKeyField as Root,
  StoredKeyFieldContent as Content,
  StoredKeyFieldLabel as Label,
};
