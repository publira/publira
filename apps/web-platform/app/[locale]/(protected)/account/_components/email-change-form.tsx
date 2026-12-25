import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import * as Field from "@publira/ui-components/field";
import { Input } from "@publira/ui-components/input";
import * as PasswordInput from "@publira/ui-components/password-input";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import Link from "next/link";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { Message } from "#components/message";

import { requestPlatformEmailChangeAction } from "../_lib/actions";

/** The section and its heading, around the form or what stands in its place. */
const EmailChangeSection = ({ children }: { children: ReactNode }) => (
  <ConsoleSection.Root>
    <ConsoleSection.Header>
      <ConsoleSection.Heading>
        <ConsoleSection.Title>
          <Suspense fallback={<SkeletonLine className="h-6 w-40" />}>
            <Message message="platform.settings.email_change_title" />
          </Suspense>
        </ConsoleSection.Title>
        <ConsoleSection.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
            <Message message="platform.settings.email_change_description" />
          </Suspense>
        </ConsoleSection.Description>
      </ConsoleSection.Heading>
    </ConsoleSection.Header>
    {children}
  </ConsoleSection.Root>
);

/**
 * Stands where the form would for an operator without a password, which the
 * change is asked for with.
 */
export const EmailChangeNeedsPassword = () => (
  <EmailChangeSection>
    <p className="text-sm text-muted-foreground">
      <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
        <Message message="platform.settings.email_change_needs_password" />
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
  </EmailChangeSection>
);

/**
 * Stands where the form would until the page knows whether the operator has a
 * password. It has no field: what is typed into a fallback goes with it when
 * the form takes its place.
 */
export const EmailChangeFormSkeleton = () => (
  <EmailChangeSection>
    <div className="grid gap-4">
      <div className="grid gap-2">
        <SkeletonLine className="h-5 w-40" />
        <Skeleton className="h-10 w-full" />
      </div>
      <div className="grid gap-2">
        <SkeletonLine className="h-5 w-40" />
        <Skeleton className="h-10 w-full" />
      </div>
      <div className="grid gap-2">
        <SkeletonLine className="h-5 w-32" />
        <Skeleton className="h-10 w-full" />
        <SkeletonLine className="h-4 w-64" />
      </div>
      <SkeletonButton className="mt-2 w-40 justify-self-end" />
    </div>
  </EmailChangeSection>
);

export const EmailChangeForm = () => (
  <EmailChangeSection>
    <ActionForm.Root
      action={requestPlatformEmailChangeAction}
      className="grid gap-4"
    >
      <Field.Root>
        <Field.Label required>
          <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
            <Message message="platform.settings.email_change_current" />
          </Suspense>
        </Field.Label>
        <Field.Content>
          <Input
            autoComplete="email"
            name="current_email"
            placeholder="current@example.com"
            required
            type="email"
          />
        </Field.Content>
      </Field.Root>

      <Field.Root>
        <Field.Label required>
          <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
            <Message message="platform.settings.email_change_new" />
          </Suspense>
        </Field.Label>
        <Field.Content>
          <Input
            autoComplete="email"
            name="new_email"
            placeholder="new@example.com"
            required
            type="email"
          />
        </Field.Content>
      </Field.Root>

      <Field.Root>
        <Field.Label required>
          <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
            <Message message="platform.settings.email_change_password" />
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
          <Field.Description>
            <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
              <Message message="platform.settings.email_change_password_help" />
            </Suspense>
          </Field.Description>
        </Field.Content>
      </Field.Root>

      <div className="mt-2 flex justify-end gap-2">
        <Suspense fallback={<SkeletonButton className="w-40" />}>
          <ActionForm.Submit>
            <Message message="platform.settings.email_change_submit" />
          </ActionForm.Submit>
        </Suspense>
      </div>
    </ActionForm.Root>
  </EmailChangeSection>
);
