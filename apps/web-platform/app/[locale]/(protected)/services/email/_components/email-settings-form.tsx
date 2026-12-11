import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import { Button } from "@publira/ui-components/button";
import * as Dialog from "@publira/ui-components/dialog";
import * as Field from "@publira/ui-components/field";
import { FormMessage } from "@publira/ui-components/form-message";
import { Input } from "@publira/ui-components/input";
import { Select } from "@publira/ui-components/select";
import { SkeletonLine } from "@publira/ui-components/skeleton";
import { Fragment, Suspense } from "react";

import { Message } from "#components/message";
import * as Reauthentication from "#components/reauthentication";
import type { PlatformSmtpSettings } from "#lib/email-settings-shared";

import type {
  PlatformEmailSettingsFormState,
  PlatformSmtpTestFormState,
} from "../_lib/actions";
import * as SmtpPassword from "./smtp-password";
import { SmtpRevisionField } from "./smtp-revision-field";
import * as SmtpTest from "./smtp-test";

/** The screen holds one settings form, which the test dialog's fields join. */
const formId = "platform-smtp-settings";

interface EmailSettingsFormProps {
  /** The stored settings, or nothing when they could not be read. */
  initialSettings?: PlatformSmtpSettings;
  loadErrorMessage?: string;
  saveAction: (
    prevState: PlatformEmailSettingsFormState,
    formData: FormData
  ) => Promise<PlatformEmailSettingsFormState>;
  testAction: (
    prevState: PlatformSmtpTestFormState,
    formData: FormData
  ) => Promise<PlatformSmtpTestFormState>;
}

export const EmailSettingsForm = ({
  initialSettings,
  loadErrorMessage,
  saveAction,
  testAction,
}: EmailSettingsFormProps) => (
  <ConsoleSection.Root>
    <ConsoleSection.Header>
      <ConsoleSection.Heading>
        <ConsoleSection.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-40" />}>
            <Message message="platform.settings.smtp_card_title" />
          </Suspense>
        </ConsoleSection.Title>
        <ConsoleSection.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
            <Message message="platform.settings.smtp_card_description" />
          </Suspense>
        </ConsoleSection.Description>
      </ConsoleSection.Heading>
    </ConsoleSection.Header>
    {/* An `ActionForm` resets the fields only after its own save succeeds,
        so a test run from the dialog leaves what the operator typed. */}
    <ActionForm.Root
      action={saveAction}
      className="grid gap-5 sm:max-w-3xl"
      id={formId}
    >
      <Reauthentication.Request />
      {/* Without the stored settings there is nothing true to show or
          revision to save against, so the form has no fields, and Save and
          the test stay closed until the read succeeds. */}
      {initialSettings ? (
        // A save refreshes the settings; the new revision remounts the fields
        // instead of changing a mounted field's default.
        <Fragment key={initialSettings.revision}>
          <SmtpRevisionField revision={initialSettings.revision} />

          <Field.Root>
            <Field.Label required>
              <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
                <Message message="platform.settings.host" />
              </Suspense>
            </Field.Label>
            <Field.Content>
              <Input
                defaultValue={initialSettings.host}
                name="host"
                placeholder="smtp.example.com"
                required
                type="text"
              />
            </Field.Content>
          </Field.Root>

          <Field.Root>
            <Field.Label required>
              <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
                <Message message="platform.settings.port" />
              </Suspense>
            </Field.Label>
            <Field.Content>
              <Input
                defaultValue={String(initialSettings.port || 587)}
                min={1}
                max={65_535}
                name="port"
                required
                type="number"
              />
            </Field.Content>
          </Field.Root>

          <Field.Root>
            <Field.Label>
              <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
                <Message message="platform.settings.username" />
              </Suspense>
            </Field.Label>
            <Field.Content>
              <Input
                defaultValue={initialSettings.username}
                name="username"
                type="text"
              />
              <ActionForm.FieldError name="username" />
            </Field.Content>
            <Field.Description>
              <Suspense fallback={<SkeletonLine className="h-3 w-64" />}>
                <Message message="platform.settings.username_help" />
              </Suspense>
            </Field.Description>
          </Field.Root>

          <SmtpPassword.Root hasStoredPassword={initialSettings.hasPassword}>
            <Field.Root>
              <Field.Label>
                <Suspense fallback={<SkeletonLine className="h-4 w-20" />}>
                  <Message message="platform.settings.password" />
                </Suspense>
              </Field.Label>
              <Field.Content>
                <SmtpPassword.While mode="keep">
                  <div className="flex flex-wrap items-center gap-3">
                    <SmtpPassword.Masked />
                    <SmtpPassword.ModeButton mode="replace">
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-16" />}
                      >
                        <Message message="platform.settings.password_change" />
                      </Suspense>
                    </SmtpPassword.ModeButton>
                    <SmtpPassword.ModeButton mode="clear">
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-16" />}
                      >
                        <Message message="platform.settings.password_remove" />
                      </Suspense>
                    </SmtpPassword.ModeButton>
                  </div>
                </SmtpPassword.While>
                <SmtpPassword.While mode="replace">
                  <div className="flex flex-wrap items-center gap-3">
                    <SmtpPassword.Input />
                    <SmtpPassword.Stored>
                      <SmtpPassword.ModeButton mode="keep">
                        <Suspense
                          fallback={<SkeletonLine className="h-4 w-16" />}
                        >
                          <Message message="platform.settings.password_undo" />
                        </Suspense>
                      </SmtpPassword.ModeButton>
                    </SmtpPassword.Stored>
                  </div>
                </SmtpPassword.While>
                <SmtpPassword.While mode="clear">
                  <div className="flex flex-wrap items-center gap-3">
                    <p className="text-sm text-muted-foreground">
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-40" />}
                      >
                        <Message message="platform.settings.password_removed" />
                      </Suspense>
                    </p>
                    <SmtpPassword.ModeButton mode="keep">
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-24" />}
                      >
                        <Message message="platform.settings.password_remove_cancel" />
                      </Suspense>
                    </SmtpPassword.ModeButton>
                  </div>
                </SmtpPassword.While>
                <ActionForm.FieldError name="password" />
              </Field.Content>
              <SmtpPassword.Stored>
                <SmtpPassword.While mode="replace">
                  <Field.Description>
                    <Suspense fallback={<SkeletonLine className="h-3 w-64" />}>
                      <Message message="platform.settings.password_replace_help" />
                    </Suspense>
                  </Field.Description>
                </SmtpPassword.While>
              </SmtpPassword.Stored>
            </Field.Root>
          </SmtpPassword.Root>

          <Field.Root>
            <Field.Label required>
              <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
                <Message message="platform.settings.smtp_encryption" />
              </Suspense>
            </Field.Label>
            <Field.Content>
              <Select
                defaultValue={initialSettings.encryption || "starttls"}
                items={[
                  { label: "TLS", value: "tls" },
                  { label: "STARTTLS", value: "starttls" },
                  {
                    label: (
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-12" />}
                      >
                        <Message message="platform.settings.encryption_none" />
                      </Suspense>
                    ),
                    value: "none",
                  },
                ]}
                name="encryption"
                required
              />
              <ActionForm.FieldError name="encryption" />
            </Field.Content>
          </Field.Root>

          <Field.Root>
            <Field.Label required>
              <Suspense fallback={<SkeletonLine className="h-4 w-24" />}>
                <Message message="platform.settings.from_address" />
              </Suspense>
            </Field.Label>
            <Field.Content>
              <Input
                defaultValue={initialSettings.fromAddress}
                name="from_address"
                placeholder="noreply@example.com"
                required
                type="email"
              />
            </Field.Content>
          </Field.Root>

          <Field.Root>
            <Field.Label>
              <Suspense fallback={<SkeletonLine className="h-4 w-28" />}>
                <Message message="platform.settings.reply_to" />
              </Suspense>
            </Field.Label>
            <Field.Content>
              <Input
                defaultValue={initialSettings.replyTo}
                name="reply_to"
                placeholder="support@example.com"
                type="email"
              />
            </Field.Content>
          </Field.Root>
        </Fragment>
      ) : null}

      {loadErrorMessage ? (
        <FormMessage variant="destructive">{loadErrorMessage}</FormMessage>
      ) : null}

      <div className="flex flex-wrap gap-3">
        <Dialog.Root>
          <Dialog.Trigger
            render={
              <Button
                disabled={initialSettings === undefined}
                type="button"
                variant="outline"
              />
            }
          >
            <Suspense fallback={<SkeletonLine className="h-4 w-28" />}>
              <Message message="platform.settings.smtp_test" />
            </Suspense>
          </Dialog.Trigger>
          <Dialog.Portal>
            <Dialog.Backdrop />
            <Dialog.Viewport>
              <Dialog.Popup>
                <SmtpTest.Root action={testAction} form={formId}>
                  <Dialog.Header>
                    <Dialog.Title>
                      <Suspense
                        fallback={<SkeletonLine className="h-5 w-48" />}
                      >
                        <Message message="platform.settings.smtp_test_title" />
                      </Suspense>
                    </Dialog.Title>
                    <Dialog.Description>
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-72" />}
                      >
                        <Message message="platform.settings.smtp_test_description" />
                      </Suspense>
                    </Dialog.Description>
                  </Dialog.Header>

                  <div className="mt-4 grid gap-4">
                    <SmtpTest.SendToSelf>
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-40" />}
                      >
                        <Message message="platform.settings.smtp_test_self" />
                      </Suspense>
                    </SmtpTest.SendToSelf>
                    <SmtpTest.Recipient>
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-32" />}
                      >
                        <Message message="platform.settings.smtp_test_custom" />
                      </Suspense>
                    </SmtpTest.Recipient>
                    <SmtpTest.Result />
                  </div>

                  <Dialog.Footer>
                    <Dialog.Close
                      render={<Button type="button" variant="outline" />}
                    >
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-12" />}
                      >
                        <Message message="platform.settings.smtp_test_close" />
                      </Suspense>
                    </Dialog.Close>
                    <SmtpTest.Submit>
                      <ActionForm.Idle>
                        <Suspense
                          fallback={<SkeletonLine className="h-4 w-20" />}
                        >
                          <Message message="platform.settings.smtp_test_submit" />
                        </Suspense>
                      </ActionForm.Idle>
                      <ActionForm.Pending>
                        <Suspense
                          fallback={<SkeletonLine className="h-4 w-20" />}
                        >
                          <Message message="platform.settings.smtp_test_pending" />
                        </Suspense>
                      </ActionForm.Pending>
                    </SmtpTest.Submit>
                  </Dialog.Footer>
                </SmtpTest.Root>
              </Dialog.Popup>
            </Dialog.Viewport>
          </Dialog.Portal>
        </Dialog.Root>

        <ActionForm.Submit disabled={initialSettings === undefined}>
          <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
            <Message message="platform.common.save" />
          </Suspense>
        </ActionForm.Submit>
      </div>
    </ActionForm.Root>
  </ConsoleSection.Root>
);
