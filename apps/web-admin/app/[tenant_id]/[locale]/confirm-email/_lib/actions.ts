"use server";

import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormDataInput } from "@publira/utils/form-data";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import { getActionContext } from "#lib/action-messages";
import { confirmAdminEmailChange } from "#lib/auth";
import type { AdminEmailChangeConfirmResult } from "#lib/auth";
import { authTokenFormSchema } from "#lib/auth-input";
import { ADMIN_SESSION_CACHE_TAG } from "#lib/auth-shared";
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
  const { locale, tenantId } = await getActionContext(formData);

  const token = await authTokenFormSchema(locale);

  const parsed = z.object({ token }).safeParse(
    toFormDataInput(formData, {
      token: "value",
    })
  );

  if (!parsed.success) {
    redirect(buildConfirmEmailPath());
  }

  const result = await confirmAdminEmailChange(tenantId, parsed.data.token);

  // The operator's address is on their own account read and the tenant's
  // member list.
  updateTag(tenantMembersCacheTag(tenantId));
  updateTag(ADMIN_SESSION_CACHE_TAG);

  redirect(buildConfirmEmailPath(confirmEmailStatus(result)));
};
