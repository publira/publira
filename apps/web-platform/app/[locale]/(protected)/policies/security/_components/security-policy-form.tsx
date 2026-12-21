import * as ConsoleSection from "@publira/layouts/admin/console-section";
import * as ActionForm from "@publira/ui-components/action-form";
import { Checkbox } from "@publira/ui-components/checkbox";
import * as Field from "@publira/ui-components/field";
import { FormMessage } from "@publira/ui-components/form-message";
import { Input } from "@publira/ui-components/input";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Fragment, Suspense } from "react";

import { Message } from "#components/message";
import * as Reauthentication from "#components/reauthentication";
import type { PlatformSecuritySettings } from "#lib/platform-policy";

import { updatePlatformSecurityPolicyAction } from "../../_lib/actions";

export const SecurityPolicyForm = ({
  values,
  revision,
  loadErrorMessage,
}: {
  values: PlatformSecuritySettings;
  revision: bigint;
  loadErrorMessage?: string;
}) => (
  <ConsoleSection.Root>
    <ConsoleSection.Header>
      <ConsoleSection.Heading>
        <ConsoleSection.Title>
          <Suspense fallback={<SkeletonLine className="h-5 w-32" />}>
            <Message message="platform.policy.security.title" />
          </Suspense>
        </ConsoleSection.Title>
        <ConsoleSection.Description>
          <Suspense fallback={<SkeletonLine className="h-4 w-80" />}>
            <Message message="platform.policy.security.description" />
          </Suspense>
        </ConsoleSection.Description>
      </ConsoleSection.Heading>
    </ConsoleSection.Header>
    <ActionForm.Root
      action={updatePlatformSecurityPolicyAction}
      className="grid gap-4 sm:max-w-3xl"
    >
      <Reauthentication.Request />
      <input name="revision" type="hidden" value={String(revision)} />
      {/* A save refreshes the policy; the new revision remounts the fields
          instead of changing a mounted field's default. */}
      <Fragment key={revision}>
        <Field.Root>
          <div className="flex items-center gap-2">
            <Checkbox
              defaultChecked={values.tenantCoinsAllowed}
              disabled={Boolean(loadErrorMessage)}
              name="tenant_coins_allowed"
            />
            <Field.Label>
              <Suspense fallback={<SkeletonLine className="h-4 w-48" />}>
                <Message message="platform.policy.security.tenant_coins_allowed" />
              </Suspense>
            </Field.Label>
          </div>
          <Field.Description>
            <Suspense fallback={<SkeletonLine className="h-3 w-80" />}>
              <Message message="platform.policy.security.tenant_coins_allowed_help" />
            </Suspense>
          </Field.Description>
        </Field.Root>
        <Field.Root className="flex items-center gap-2">
          <Checkbox
            defaultChecked={values.mfaRequiredForPlatformOperator}
            disabled={Boolean(loadErrorMessage)}
            name="mfa_required_for_platform_operator"
          />
          <Field.Label>
            <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
              <Message message="platform.policy.security.mfa_required_for_platform_operator" />
            </Suspense>
          </Field.Label>
        </Field.Root>
        <Field.Root className="flex items-center gap-2">
          <Checkbox
            defaultChecked={values.mfaRequiredForTenantAdmin}
            disabled={Boolean(loadErrorMessage)}
            name="mfa_required_for_tenant_admin"
          />
          <Field.Label>
            <Suspense fallback={<SkeletonLine className="h-4 w-64" />}>
              <Message message="platform.policy.security.mfa_required" />
            </Suspense>
          </Field.Label>
        </Field.Root>
        <Field.Root>
          <Field.Label>
            <Suspense fallback={<SkeletonLine className="h-4 w-56" />}>
              <Message message="platform.policy.security.disposable_email_domains_url" />
            </Suspense>
          </Field.Label>
          <Field.Content>
            <Input
              autoComplete="off"
              defaultValue={values.disposableEmailDomainsUrl}
              disabled={Boolean(loadErrorMessage)}
              name="disposable_email_domains_url"
              placeholder="https://example.com/disposable_email_blocklist.conf"
              spellCheck={false}
              type="url"
            />
            <ActionForm.FieldError name="disposable_email_domains_url" />
          </Field.Content>
          <Field.Description>
            <Suspense fallback={<SkeletonLine className="h-3 w-80" />}>
              <Message message="platform.policy.security.disposable_email_domains_url_help" />
            </Suspense>
          </Field.Description>
        </Field.Root>
      </Fragment>
      {loadErrorMessage ? (
        <FormMessage variant="destructive">{loadErrorMessage}</FormMessage>
      ) : null}
      <div className="mt-2 flex justify-end">
        <Suspense fallback={<SkeletonButton className="w-20" />}>
          <ActionForm.Submit disabled={Boolean(loadErrorMessage)}>
            <Message message="platform.policy.security.save" />
          </ActionForm.Submit>
        </Suspense>
      </div>
    </ActionForm.Root>
  </ConsoleSection.Root>
);
