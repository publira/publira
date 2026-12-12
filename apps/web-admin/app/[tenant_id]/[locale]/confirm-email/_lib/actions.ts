"use server";

import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { getActionLocale } from "#lib/action-messages";
import { confirmAdminEmailChange } from "#lib/admin-auth";
import type { AdminEmailChangeConfirmResult } from "#lib/admin-auth";
import { ADMIN_SESSION_CACHE_TAG } from "#lib/admin-auth-shared";
import { authTokenFormSchema, tenantIdFormSchema } from "#lib/auth-input";
import { assertSameOrigin } from "#lib/csrf";
import { tenantMembersCacheTag } from "#lib/tenant-members";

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

  const [tenantId, token] = await Promise.all([
    tenantIdFormSchema(locale),
    authTokenFormSchema(locale),
  ]);

  const parsed = z.object({ tenantId, token }).safeParse(
    toFormDataInput(formData, {
      tenantId: { kind: "value", name: "tenant_id" },
      token: "value",
    })
  );

  if (!parsed.success) {
    redirect(buildConfirmEmailPath());
  }

  const result = await confirmAdminEmailChange(
    parsed.data.tenantId,
    parsed.data.token
  );

  // The operator's address is on their own account read and the tenant's
  // member list.
  updateTag(tenantMembersCacheTag(parsed.data.tenantId));
  updateTag(ADMIN_SESSION_CACHE_TAG);

  redirect(buildConfirmEmailPath(confirmEmailStatus(result)));
};
