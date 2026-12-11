"use server";

import type * as ActionForm from "@publira/ui-components/action-form";
import { updateTag } from "next/cache";
import { z } from "zod";

import { platformAuditLogsCacheTag } from "./audit-logs";
import { mfaCodeFormSchema } from "./auth-input";
import { withPlatformSessionReauth } from "./auth-session";
import { assertSameOrigin } from "./csrf";
import { getPlatformLocale } from "./locale";
import { getMessagesFor } from "./messages";
import { PLATFORM_MFA_STATUS_CACHE_TAG } from "./platform-mfa";
import { reauthenticatePlatform } from "./reauthentication";
import type {
  ReauthenticatePlatformInput,
  ReauthenticatePlatformResult,
} from "./reauthentication";

const passwordFieldSchema = z.string().max(1024).catch("");

/**
 * The one proof the dialog's form carries: the password typed in, or else the
 * code typed in. `null` when it carries neither.
 */
const parseProof = (formData: FormData): ReauthenticatePlatformInput | null => {
  const password = passwordFieldSchema.parse(formData.get("password") ?? "");

  if (password !== "") {
    return { password };
  }

  const code = mfaCodeFormSchema.safeParse(formData.get("code"));

  return code.success ? { code: code.data } : null;
};

/**
 * Prove the operator again and keep the step-up token it earns, so the form
 * the API refused for want of one can be sent again.
 */
export const reauthenticateAction = async (
  _previousState: ActionForm.State,
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const locale = await getPlatformLocale();
  const proof = parseProof(formData);

  if (!proof) {
    const t = await getMessagesFor(locale);
    const required = t("platform.reauthentication.errors.password_required");

    return {
      fieldErrors: { password: required },
      message: required,
      ok: false,
    };
  }

  let result: ReauthenticatePlatformResult;

  try {
    result = await withPlatformSessionReauth(() =>
      reauthenticatePlatform(proof, locale)
    );
  } finally {
    // The API records every proof it is sent, a refused one included, and a
    // recovery code it takes is spent, so both reads are stale whatever the
    // call came to.
    updateTag(platformAuditLogsCacheTag);
    updateTag(PLATFORM_MFA_STATUS_CACHE_TAG);
  }

  if (!result.ok) {
    return {
      fieldErrors: result.fieldErrors,
      message: result.message,
      ok: false,
    };
  }

  return { message: "", ok: true };
};
