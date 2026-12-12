"use server";

import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormDataInput } from "@publira/utils/form-data";
import { redirect } from "next/navigation";

import { getActionLocale } from "#lib/action-messages";
import { confirmAdminEmailChange } from "#lib/admin-auth";
import type { AdminEmailChangeConfirmResult } from "#lib/admin-auth";
import { authTokenFormSchema, tenantIdFormSchema } from "#lib/auth-input";
import { assertSameOrigin } from "#lib/csrf";

import type { ConfirmEmailStatus } from "./search-params";

const confirmEmailStatus = (
  result: AdminEmailChangeConfirmResult | null
): ConfirmEmailStatus => {
  if (result?.changed) {
    return "changed";
  }

  if (result?.confirmed) {
    return result.pendingConfirmationFor === "current_email"
      ? "pending_current_email"
      : "pending_new_email";
  }

  return "failed";
};

/**
 * The outcome replaces the token in the address, so reloading the screen
 * shows what happened instead of offering the confirmation again.
 */
const buildConfirmEmailPath = (status?: ConfirmEmailStatus): string =>
  status
    ? `/confirm-email?${new URLSearchParams({ status }).toString()}`
    : "/confirm-email";

/**
 * Spends the link's token. Opening the link only offers this, so a client
 * that fetches the link without the operator — a mail scanner, a previewer —
 * confirms nothing.
 */
export const confirmEmailAction = async (
  _prevState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getActionLocale(formData);

  const input = toFormDataInput(formData, {
    tenantId: { kind: "value", name: "tenant_id" },
    token: "value",
  });

  const [tenantIdSchema, tokenSchema] = await Promise.all([
    tenantIdFormSchema(locale),
    authTokenFormSchema(locale),
  ]);

  const tenantId = tenantIdSchema.safeParse(input.tenantId);
  const token = tokenSchema.safeParse(input.token);

  if (!(tenantId.success && token.success)) {
    redirect(buildConfirmEmailPath());
  }

  const result = await confirmAdminEmailChange(tenantId.data, token.data);

  redirect(buildConfirmEmailPath(confirmEmailStatus(result)));
};
