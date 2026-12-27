import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as Field from "@publira/ui-components/field";
import { RadioGroup } from "@publira/ui-components/radio-group";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import { StoredFields } from "#components/stored-fields";
import type { TenantAgeVerification } from "#lib/tenant-age-verification-shared";

import { updateTenantAgeVerificationAction } from "../_lib/age-verification-actions";
import * as SettingsCard from "./settings-card";

interface TenantAgeVerificationFormProps {
  canEdit: boolean;
  /** The saved rule, absent when the read failed. */
  initialAgeVerification?: TenantAgeVerification;
  loadErrorMessage?: string;
  tenantId: string;
}

export const TenantAgeVerificationForm = ({
  canEdit,
  initialAgeVerification,
  loadErrorMessage,
  tenantId,
}: TenantAgeVerificationFormProps) => (
  <SettingsCard.Root canEdit={canEdit} loadErrorMessage={loadErrorMessage}>
    <ConsoleSection.Header>
      <ConsoleSection.Heading>
        <ConsoleSection.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-40" />}>
            <Message message="admin.settings.age_verification.title" />
          </Suspense>
        </ConsoleSection.Title>
        <ConsoleSection.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="admin.settings.age_verification.description" />
          </Suspense>
        </ConsoleSection.Description>
      </ConsoleSection.Heading>
    </ConsoleSection.Header>
    <SettingsCard.Form action={updateTenantAgeVerificationAction}>
      <input name="tenant_id" type="hidden" value={tenantId} />

      <SettingsCard.Fieldset>
        <StoredFields stored={initialAgeVerification}>
          <Field.Root>
            <Field.Label>
              <Suspense fallback={<SkeletonLine className="h-4 w-32" />}>
                <Message message="admin.settings.age_verification.label" />
              </Suspense>
            </Field.Label>
            <Field.Content>
              {/* The rungs in ladder order: nothing proven, then r18, then both ratings. */}
              <RadioGroup
                defaultValue={initialAgeVerification}
                items={[
                  {
                    description: (
                      <Suspense
                        fallback={<SkeletonLine className="h-3 w-64" />}
                      >
                        <Message message="admin.settings.age_verification.options.none.description" />
                      </Suspense>
                    ),
                    label: (
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-32" />}
                      >
                        <Message message="admin.settings.age_verification.options.none.label" />
                      </Suspense>
                    ),
                    value: "none",
                  },
                  {
                    description: (
                      <Suspense
                        fallback={<SkeletonLine className="h-3 w-64" />}
                      >
                        <Message message="admin.settings.age_verification.options.r18.description" />
                      </Suspense>
                    ),
                    label: (
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-32" />}
                      >
                        <Message message="admin.settings.age_verification.options.r18.label" />
                      </Suspense>
                    ),
                    value: "r18",
                  },
                  {
                    description: (
                      <Suspense
                        fallback={<SkeletonLine className="h-3 w-64" />}
                      >
                        <Message message="admin.settings.age_verification.options.r15_and_r18.description" />
                      </Suspense>
                    ),
                    label: (
                      <Suspense
                        fallback={<SkeletonLine className="h-4 w-32" />}
                      >
                        <Message message="admin.settings.age_verification.options.r15_and_r18.label" />
                      </Suspense>
                    ),
                    value: "r15_and_r18",
                  },
                ]}
                name="age_verification"
              />
            </Field.Content>
          </Field.Root>
        </StoredFields>
      </SettingsCard.Fieldset>

      <SettingsCard.Notices>
        <Suspense fallback={<SkeletonLine className="h-4 w-72" />}>
          <Message message="admin.settings.age_verification.load_error_hint" />
        </Suspense>
      </SettingsCard.Notices>

      <SettingsCard.Actions>
        <Suspense fallback={<SkeletonButton className="w-48" />}>
          <SettingsCard.Submit>
            <SettingsCard.SubmitLabel>
              <Message message="admin.settings.age_verification.submit" />
            </SettingsCard.SubmitLabel>
          </SettingsCard.Submit>
        </Suspense>
      </SettingsCard.Actions>
    </SettingsCard.Form>
  </SettingsCard.Root>
);
