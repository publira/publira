import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import * as Field from "@publira/ui-components/field";
import * as PasswordInput from "@publira/ui-components/password-input";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { PASSWORD_MIN_LENGTH } from "@publira/utils/password";
import { Suspense } from "react";

import { Message } from "#components/message";
import { CHANGE_PASSWORD_SECTION_ID } from "#lib/change-password-path";

import { changePlatformPasswordAction } from "../_lib/password-actions";

export const PasswordChangeForm = () => (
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
  </ConsoleSection.Root>
);
