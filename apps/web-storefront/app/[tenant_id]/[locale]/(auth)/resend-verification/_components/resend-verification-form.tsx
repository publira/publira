import * as AuthScreen from "@publira/layouts/auth-screen";
import * as ActionForm from "@publira/ui-components/action-form";
import * as Field from "@publira/ui-components/field";
import { Input } from "@publira/ui-components/input";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { LocaleField } from "#components/locale-field";
import { Message } from "#components/message";
import { TenantIdField } from "#components/tenant-id-field";

import { ReturnToLink } from "../../_components/return-to-link";
import { readReturnTo } from "../../_lib/return-to";
import type { ReturnToSearchParams } from "../../_lib/return-to";
import { requestEmailVerificationAction } from "../_lib/actions";

const ReturnToField = async ({
  searchParams,
}: {
  searchParams: ReturnToSearchParams;
}) => (
  <input
    name="returnTo"
    type="hidden"
    value={await readReturnTo(searchParams)}
  />
);

export const ResendVerificationForm = ({
  searchParams,
}: {
  searchParams: ReturnToSearchParams;
}) => (
  <>
    <AuthScreen.Body>
      <AuthScreen.Note>
        <Suspense fallback={<SkeletonLine className="h-4 w-full" />}>
          <Message message="storefront.auth.resend_verification.description" />
        </Suspense>
      </AuthScreen.Note>

      <ActionForm.Root
        action={requestEmailVerificationAction}
        className="grid gap-4"
      >
        <LocaleField />
        <TenantIdField />
        <Suspense fallback={null}>
          <ReturnToField searchParams={searchParams} />
        </Suspense>

        <Field.Root>
          <Field.Label required>
            <Suspense fallback={<SkeletonLine className="h-4 w-28" />}>
              <Message message="storefront.auth.fields.email_label" />
            </Suspense>
          </Field.Label>
          <Field.Content>
            <Input
              autoComplete="email"
              name="email"
              placeholder="your@email.com"
              required
              type="email"
            />
          </Field.Content>
        </Field.Root>
        <Suspense fallback={<SkeletonButton className="w-40" />}>
          <ActionForm.Submit className="justify-self-start">
            <ActionForm.Idle>
              <Message message="storefront.auth.resend_verification.submit" />
            </ActionForm.Idle>
            <ActionForm.Pending>
              <Message message="storefront.auth.resend_verification.submitting" />
            </ActionForm.Pending>
          </ActionForm.Submit>
        </Suspense>
      </ActionForm.Root>
    </AuthScreen.Body>

    <AuthScreen.Footer>
      <p>
        <Suspense fallback={<SkeletonLine className="inline-block h-4 w-32" />}>
          <ReturnToLink href="/login" searchParams={searchParams}>
            <Message message="storefront.auth.fields.to_login" />
          </ReturnToLink>
        </Suspense>
      </p>
    </AuthScreen.Footer>
  </>
);
