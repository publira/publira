import * as AuthScreen from "@publira/layouts/auth-screen";
import * as ActionForm from "@publira/ui-components/action-form";
import * as Field from "@publira/ui-components/field";
import { Input } from "@publira/ui-components/input";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import Link from "next/link";
import { Suspense } from "react";

import { Message } from "#components/message";

import { requestPasswordResetAction } from "../_lib/actions";

export const ResetPasswordForm = () => (
  <>
    <AuthScreen.Body>
      <ActionForm.Root
        action={requestPasswordResetAction}
        className="grid gap-4"
      >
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
        <Suspense fallback={<SkeletonButton className="w-40" />}>
          <ActionForm.Submit className="justify-self-start">
            <Message message="platform.auth.reset_password.submit" />
          </ActionForm.Submit>
        </Suspense>
      </ActionForm.Root>
    </AuthScreen.Body>

    <AuthScreen.Footer>
      <p>
        <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
          <Link
            className="text-primary underline underline-offset-4"
            href="/login"
          >
            <Message message="platform.auth.reset_password.to_login" />
          </Link>
        </Suspense>
      </p>
    </AuthScreen.Footer>
  </>
);
