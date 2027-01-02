"use client";

import * as ActionForm from "@publira/ui-components/action-form";
import * as Field from "@publira/ui-components/field";
import { Input } from "@publira/ui-components/input";
import * as PasswordInput from "@publira/ui-components/password-input";

import { ClientMessage } from "#components/client-message";
import type { OperatorProofOptions } from "#lib/operator-proof";

/**
 * What an operator types to prove who they are while signed in, posted as
 * `password` and `code`. One of them is enough, and `OperatorProofPasskey` and
 * `OperatorProofProviders` are the ways to prove it without typing. The field of a proof the
 * operator does not have is left out, and an operator with no proof at all,
 * whose only provider the platform no longer has a client for, is told how to
 * get one.
 */
export const OperatorProofFields = ({
  authenticator,
  passkey,
  password,
  providers,
}: OperatorProofOptions) => (
  <>
    {password || authenticator || passkey || providers.length > 0 ? null : (
      <p className="text-sm text-muted-foreground">
        <ClientMessage message="platform.reauthentication.no_proof" />
      </p>
    )}
    {password ? (
      <Field.Root>
        <Field.Label>
          <ClientMessage message="platform.reauthentication.password_label" />
        </Field.Label>
        <Field.Content>
          <PasswordInput.Root>
            <PasswordInput.Control
              autoComplete="current-password"
              name="password"
            />
            <PasswordInput.Toggle>
              <ClientMessage message="platform.common.show_password" />
            </PasswordInput.Toggle>
          </PasswordInput.Root>
          <ActionForm.FieldError name="password" />
        </Field.Content>
      </Field.Root>
    ) : null}
    {authenticator ? (
      <Field.Root>
        <Field.Label>
          {password ? (
            <ClientMessage message="platform.reauthentication.code_label" />
          ) : (
            <ClientMessage message="platform.reauthentication.code_only_label" />
          )}
        </Field.Label>
        <Field.Content>
          <Input
            autoComplete="one-time-code"
            // A recovery code carries letters and a separator, so the
            // numeric keypad would get in its way here.
            inputMode="text"
            name="code"
            type="text"
          />
          <ActionForm.FieldError name="code" />
          <Field.Description>
            {password ? (
              <ClientMessage message="platform.reauthentication.code_description" />
            ) : (
              <ClientMessage message="platform.reauthentication.code_only_description" />
            )}
          </Field.Description>
        </Field.Content>
      </Field.Root>
    ) : null}
  </>
);
