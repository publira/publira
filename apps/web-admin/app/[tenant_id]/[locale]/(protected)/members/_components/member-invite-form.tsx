import * as ActionForm from "@publira/ui-components/action-form";
import * as Field from "@publira/ui-components/field";
import { Input } from "@publira/ui-components/input";
import { Select } from "@publira/ui-components/select";
import { SkeletonButton, SkeletonLine } from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import * as Reauthentication from "#components/reauthentication";

import { createTenantAdminInvitationAction } from "../_lib/actions";
import { memberRoleItems } from "./member-role-items";

/**
 * Invites one address to hold the chosen console role. The Action words its
 * own result: a mailed invitation, or an address that already belonged to a
 * user of the tenant and was given the role on the spot.
 *
 * The role starts at Editor rather than Tenant admin, so that sending the form
 * without looking at it never hands out the role that can change the staff.
 */
export const MemberInviteForm = ({ tenantId }: { tenantId: string }) => (
  <ActionForm.Root
    action={createTenantAdminInvitationAction}
    className="grid gap-4"
  >
    <Reauthentication.Request />
    <input name="tenant_id" type="hidden" value={tenantId} />
    <ActionForm.Fieldset className="grid gap-4 sm:max-w-sm">
      <Field.Root>
        <Field.Label required>
          <Suspense fallback={<SkeletonLine className="h-4 w-28" />}>
            <Message message="admin.members.invite_email" />
          </Suspense>
        </Field.Label>
        <Field.Content>
          <Input autoComplete="off" name="email" required type="email" />
          <ActionForm.FieldError name="email" />
        </Field.Content>
      </Field.Root>
      <Field.Root>
        <Field.Label required>
          <Suspense fallback={<SkeletonLine className="h-4 w-12" />}>
            <Message message="admin.members.invite_role" />
          </Suspense>
        </Field.Label>
        <Field.Content>
          <Select
            defaultValue="tenant_editor"
            items={memberRoleItems}
            name="role"
          />
          <ActionForm.FieldError name="role" />
        </Field.Content>
      </Field.Root>
    </ActionForm.Fieldset>
    <div className="flex justify-end">
      <Suspense fallback={<SkeletonButton className="w-28" />}>
        <ActionForm.Submit>
          <Message message="admin.members.invite_action" />
        </ActionForm.Submit>
      </Suspense>
    </div>
  </ActionForm.Root>
);
