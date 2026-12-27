import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import * as Field from "@publira/ui-components/field";
import { Input } from "@publira/ui-components/input";
import * as PasswordInput from "@publira/ui-components/password-input";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import Link from "next/link";
import { Suspense } from "react";
import type { ReactNode } from "react";

import { Message } from "#components/message";

import { requestEmailChangeAction } from "../_lib/email-change-actions";

interface EmailChangeFormProps {
  tenantId: string;
}

/** The section and its heading, around the form or what stands in its place. */
const EmailChangeSection = ({ children }: { children: ReactNode }) => (
  <ConsoleSection.Root>
    <ConsoleSection.Header>
      <ConsoleSection.Heading>
        <ConsoleSection.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-40" />}>
            <Message message="admin.settings.email_change.title" />
          </Suspense>
        </ConsoleSection.Title>
        <ConsoleSection.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="admin.settings.email_change.description" />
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
        <Message message="admin.settings.email_change.needs_password" />
      </Suspense>
    </p>
    <p className="text-sm">
      <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
        <Link
          className="text-primary underline underline-offset-4"
          href="/forgot-password"
        >
          <Message message="admin.settings.set_password_link" />
        </Link>
      </Suspense>
    </p>
  </EmailChangeSection>
);

export const EmailChangeForm = ({ tenantId }: EmailChangeFormProps) => (
  <EmailChangeSection>
    <ActionForm.Root action={requestEmailChangeAction} className="grid gap-4">
      <input name="tenant_id" type="hidden" value={tenantId} />

      <ActionForm.Fieldset className="grid gap-4">
        <Field.Root>
          <Field.Label required>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="admin.settings.email_change.current_email" />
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
            <ActionForm.FieldError name="current_email" />
          </Field.Content>
        </Field.Root>

        <Field.Root>
          <Field.Label required>
            <Suspense fallback={<SkeletonLine className="h-4 w-40" />}>
              <Message message="admin.settings.email_change.new_email" />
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
            <ActionForm.FieldError name="new_email" />
          </Field.Content>
        </Field.Root>

        <Field.Root>
          <Field.Label required>
            <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
              <Message message="admin.settings.email_change.current_password" />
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
                  <Message message="admin.common.show_password" />
                </PasswordInput.Toggle>
              </Suspense>
            </PasswordInput.Root>
            <ActionForm.FieldError name="current_password" />
            <Field.Description>
              <Suspense fallback={<SkeletonLine className="h-4 w-3/4" />}>
                <Message message="admin.settings.email_change.password_description" />
              </Suspense>
            </Field.Description>
          </Field.Content>
        </Field.Root>
      </ActionForm.Fieldset>

      <div className="mt-2 flex justify-end gap-2">
        <Suspense fallback={<SkeletonButton className="w-48" />}>
          <ActionForm.Submit>
            <ActionForm.Idle>
              <Message message="admin.settings.email_change.submit" />
            </ActionForm.Idle>
            <ActionForm.Pending>
              <Message message="admin.settings.email_change.submitting" />
            </ActionForm.Pending>
          </ActionForm.Submit>
        </Suspense>
      </div>
    </ActionForm.Root>
  </EmailChangeSection>
);
