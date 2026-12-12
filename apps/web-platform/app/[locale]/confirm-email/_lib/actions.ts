"use server";

import type * as ActionForm from "@publira/ui-components/action-form";
import { toFormDataInput } from "@publira/utils/form-data";
import { redirect } from "next/navigation";

import { authTokenFormSchema } from "#lib/auth-input";
import { assertSameOrigin } from "#lib/csrf";
import { confirmPlatformEmailChange } from "#lib/email-change";
import type { EmailChangeConfirmResult } from "#lib/email-change";
import { getPlatformLocale } from "#lib/locale";

import type { ConfirmEmailStatus } from "./search-params";

const confirmEmailStatus = (
  result: EmailChangeConfirmResult | null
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
  const locale = await getPlatformLocale();

  const input = toFormDataInput(formData, { token: "value" });
  const schema = await authTokenFormSchema(locale);
  const parsed = schema.safeParse(input.token);

  if (!parsed.success) {
    redirect(buildConfirmEmailPath());
  }

  const result = await confirmPlatformEmailChange(parsed.data);

  redirect(buildConfirmEmailPath(confirmEmailStatus(result)));
};
