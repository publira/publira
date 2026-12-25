import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import * as Field from "@publira/ui-components/field";
import * as PasswordInput from "@publira/ui-components/password-input";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import { PASSWORD_MIN_LENGTH } from "@publira/utils/password";
import Link from "next/link";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { Message } from "#components/message";
import { CHANGE_PASSWORD_SECTION_ID } from "#lib/change-password-path";

import { changePlatformPasswordAction } from "../_lib/password-actions";

/** The section and its heading, around the form or what stands in its place. */
const PasswordChangeSection = ({ children }: { children: ReactNode }) => (
  <ConsoleSection.Root>
    <ConsoleSection.Header>
      <ConsoleSection.Heading>
        <ConsoleSection.Title id={CHANGE_PASSWORD_SECTION_ID}>
          <Suspense fallback={<SkeletonLine className="h-6 w-40" />}>
            <Message message="platform.settings.password_change_title" />
          </Suspense>
        </ConsoleSection.Title>
        <ConsoleSection.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
            <Message message="platform.settings.password_change_description" />
          </Suspense>
        </ConsoleSection.Description>
      </ConsoleSection.Heading>
    </ConsoleSection.Header>
    {children}
  </ConsoleSection.Root>
);

/** Stands where the form would for an operator who has no password to change. */
export const PasswordChangeNeedsPassword = () => (
  <PasswordChangeSection>
    <p className="text-sm text-muted-foreground">
      <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
        <Message message="platform.settings.password_change_needs_password" />
      </Suspense>
    </p>
    <p className="text-sm">
      <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
        <Link
          className="text-primary underline underline-offset-4"
          href="/reset-password"
        >
          <Message message="platform.settings.set_password_link" />
        </Link>
      </Suspense>
    </p>
  </PasswordChangeSection>
);

/** Has no field, for the reason `EmailChangeFormSkeleton` gives. */
export const PasswordChangeFormSkeleton = () => (
  <PasswordChangeSection>
    <div className="grid gap-4">
      <div className="grid gap-2">
        <SkeletonLine className="h-5 w-32" />
        <Skeleton className="h-10 w-full" />
      </div>
      <div className="grid gap-2">
        <SkeletonLine className="h-5 w-32" />
        <Skeleton className="h-10 w-full" />
        <SkeletonLine className="h-4 w-48" />
      </div>
      <div className="grid gap-2">
        <SkeletonLine className="h-5 w-40" />
        <Skeleton className="h-10 w-full" />
      </div>
      <SkeletonButton className="mt-2 w-40 justify-self-end" />
    </div>
  </PasswordChangeSection>
);

export const PasswordChangeForm = () => (
  <PasswordChangeSection>
    <ActionForm.Root
      action={changePlatformPasswordAction}
      className="grid gap-4"
    >
      <Field.Root>
        <Field.Label required>
          <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
            <Message message="platform.settings.password_change_current" />
          </Suspense>
        </Field.Label>
        <Field.Content>
          <PasswordInput.Root>
            <PasswordInput.Control
              autoComplete="current-password"
              name="current_password"
              placeholder="••••••••"
              required
            />
            <Suspense fallback={null}>
              <PasswordInput.Toggle>
                <Message message="platform.common.show_password" />
              </PasswordInput.Toggle>
            </Suspense>
          </PasswordInput.Root>
          <ActionForm.FieldError name="currentPassword" />
        </Field.Content>
      </Field.Root>

      <Field.Root>
        <Field.Label required>
          <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
            <Message message="platform.settings.password_change_new" />
          </Suspense>
        </Field.Label>
        <Field.Content>
          <PasswordInput.Root>
            <PasswordInput.Control
              autoComplete="new-password"
              name="new_password"
              placeholder="••••••••"
              required
            />
            <Suspense fallback={null}>
              <PasswordInput.Toggle>
                <Message message="platform.common.show_password" />
              </PasswordInput.Toggle>
            </Suspense>
          </PasswordInput.Root>
          <Field.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
              <Message
                message="platform.auth.fields.password_requirement"
                values={{ count: PASSWORD_MIN_LENGTH }}
              />
            </Suspense>
          </Field.Description>
          <ActionForm.FieldError name="newPassword" />
        </Field.Content>
      </Field.Root>

      <Field.Root>
        <Field.Label required>
          <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
            <Message message="platform.settings.password_change_confirm" />
          </Suspense>
        </Field.Label>
        <Field.Content>
          <PasswordInput.Root>
            <PasswordInput.Control
              autoComplete="new-password"
              name="confirm_password"
              placeholder="••••••••"
              required
            />
            <Suspense fallback={null}>
              <PasswordInput.Toggle>
                <Message message="platform.common.show_password" />
              </PasswordInput.Toggle>
            </Suspense>
          </PasswordInput.Root>
          <ActionForm.FieldError name="confirmPassword" />
        </Field.Content>
      </Field.Root>

      <div className="mt-2 flex justify-end gap-2">
        <Suspense fallback={<SkeletonButton className="w-40" />}>
          <ActionForm.Submit>
            <Message message="platform.settings.password_change_submit" />
          </ActionForm.Submit>
        </Suspense>
      </div>
    </ActionForm.Root>
  </PasswordChangeSection>
);
