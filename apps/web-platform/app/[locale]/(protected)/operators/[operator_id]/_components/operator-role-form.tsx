import * as ActionForm from "@publira/ui-components/action-form";
import * as Field from "@publira/ui-components/field";
import { Select } from "@publira/ui-components/select";
import {
  Skeleton,
  SkeletonButton,
  SkeletonLine,
} from "@publira/ui-components/skeleton";
import { Suspense } from "react";

import { Message } from "#components/message";
import * as Reauthentication from "#components/reauthentication";
import { getLocale } from "#lib/locale";
import { getMessagesFor } from "#lib/messages";
import { getOperatorRoleSelectItems } from "#lib/operator-labels";

import { updateOperatorRoleAction } from "../_lib/actions";

export const OperatorRoleForm = async ({
  currentRole,
  disabled,
  operatorId,
  operatorPublicId,
}: {
  currentRole: string;
  disabled?: boolean;
  operatorId: string;
  operatorPublicId: string;
}) => {
  const locale = await getLocale();

  const [t, roleItems] = await Promise.all([
    getMessagesFor(locale),
    getOperatorRoleSelectItems(locale),
  ]);

  return (
    <ActionForm.Root action={updateOperatorRoleAction}>
      <Reauthentication.Request />
      <input name="operator_id" type="hidden" value={operatorId} />
      <input name="operator_public_id" type="hidden" value={operatorPublicId} />
      <div className="grid gap-4">
        <Field.Root>
          <Field.Label required={!disabled}>
            <Suspense fallback={<SkeletonLine className="h-4 w-16" />}>
              <Message message="platform.common.role" />
            </Suspense>
          </Field.Label>
          <Field.Content>
            <Suspense fallback={<Skeleton className="h-10 w-full" />}>
              <Select
                defaultValue={currentRole}
                disabled={disabled}
                items={roleItems}
                key={currentRole}
                name="operator_role"
                placeholder={t("platform.common.select_placeholder")}
                required={!disabled}
              />
            </Suspense>
          </Field.Content>
        </Field.Root>
      </div>
      {disabled ? null : (
        <div className="mt-4 flex justify-end">
          <Suspense fallback={<SkeletonButton className="w-24" />}>
            <ActionForm.Submit variant="outline">
              <Message message="platform.common.save" />
            </ActionForm.Submit>
          </Suspense>
        </div>
      )}
    </ActionForm.Root>
  );
};
