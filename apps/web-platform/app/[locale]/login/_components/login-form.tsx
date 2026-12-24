import * as AuthScreen from "@publira/layouts/auth-screen";
import * as ActionForm from "@publira/ui-components/action-form";
import * as Field from "@publira/ui-components/field";
import { Input } from "@publira/ui-components/input";
import * as PasswordInput from "@publira/ui-components/password-input";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { Message } from "#components/message";

import { loginAction } from "../_lib/actions";

/** The password form, with the other ways to sign in below it as `children`. */
export const LoginForm = ({
  children,
  flash,
  nextField,
}: {
  children?: ReactNode;
  flash: ReactNode;
  nextField: ReactNode;
}) => (
  <AuthScreen.Body>
    <ActionForm.Root action={loginAction} className="grid gap-4">
      {nextField}

      <Field.Root>
        <Field.Label required>
          <Suspense fallback={<SkeletonLine className="h-4 w-28" />}>
            <Message message="platform.auth.fields.email_label" />
          </Suspense>
        </Field.Label>
        <Field.Content>
          <Input
            autoComplete="email"
            name="email"
            placeholder="operator@example.com"
            required
            type="email"
          />
        </Field.Content>
      </Field.Root>

      <Field.Root>
        <Field.Label required>
          <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
            <Message message="platform.auth.fields.password_label" />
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
                <Message message="platform.common.show_password" />
              </PasswordInput.Toggle>
            </Suspense>
          </PasswordInput.Root>
        </Field.Content>
      </Field.Root>

      {flash}
      <Suspense fallback={<SkeletonButton className="w-24" />}>
        <ActionForm.Submit className="justify-self-start">
          <Message message="platform.auth.login.submit" />
        </ActionForm.Submit>
      </Suspense>
    </ActionForm.Root>
    {children}
  </AuthScreen.Body>
);
