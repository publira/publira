import * as ActionForm from "@publira/ui-components/action-form";
import * as Field from "@publira/ui-components/field";
import { Input } from "@publira/ui-components/input";
import * as PasswordInput from "@publira/ui-components/password-input";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { Message } from "#components/message";

import { loginAction } from "../_lib/actions";

/** The password form, with `children` above its submit button. */
export const LoginForm = ({
  children,
  nextPath,
  tenantId,
}: {
  children: ReactNode;
  nextPath: string;
  tenantId: string;
}) => (
  <ActionForm.Root action={loginAction} className="grid gap-4">
    <input name="tenant_id" type="hidden" value={tenantId} />
    <input name="next" type="hidden" value={nextPath} />

    <Field.Root>
      <Field.Label required>
        <Suspense fallback={<SkeletonLine className="h-4 w-28" />}>
          <Message message="admin.auth.fields.email_label" />
        </Suspense>
      </Field.Label>
      <Field.Content>
        <Input
          autoComplete="username webauthn"
          name="email"
          placeholder="admin@example.com"
          required
          type="email"
        />
      </Field.Content>
    </Field.Root>

    <Field.Root>
      <Field.Label required>
        <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
          <Message message="admin.auth.fields.password_label" />
        </Suspense>
      </Field.Label>
      <Field.Content>
        <PasswordInput.Root>
          <PasswordInput.Control
            autoComplete="current-password"
            name="password"
            placeholder="••••••••"
            required
          />
          <Suspense fallback={null}>
            <PasswordInput.Toggle>
              <Message message="admin.common.show_password" />
            </PasswordInput.Toggle>
          </Suspense>
        </PasswordInput.Root>
      </Field.Content>
    </Field.Root>

    {children}

    <Suspense fallback={<SkeletonButton className="w-24" />}>
      <ActionForm.Submit className="justify-self-start">
        <Message message="admin.auth.login.submit" />
      </ActionForm.Submit>
    </Suspense>
  </ActionForm.Root>
);
