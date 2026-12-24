"use server";

import { randomUUID } from "node:crypto";

import type * as ActionForm from "@publira/ui-components/action-form";
import { updateTag } from "next/cache";
import { z } from "zod";

import { platformAuditLogsCacheTag } from "./audit-logs";
import {
  requirePlatformSession,
  withPlatformSessionReauth,
} from "./auth-session";
import { assertSameOrigin } from "./csrf";
import { getPlatformLocale } from "./locale";
import { getMessagesFor } from "./messages";
import { PLATFORM_MFA_STATUS_CACHE_TAG } from "./mfa";
import { missingProofMessage, parseTypedProof } from "./operator-proof";
import { startProviderSignIn } from "./provider-sign-in";
import { reauthenticatePlatform } from "./reauthentication";
import type { ReauthenticatePlatformResult } from "./reauthentication";
import { SIGN_IN_PROVIDERS } from "./sign-in-provider";
import type { SignInProvider } from "./sign-in-provider";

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
  const proof = parseTypedProof(formData);

  if (!proof) {
    return {
      ...missingProofMessage(await getMessagesFor(locale), formData),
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

/**
 * Where the dialog's window goes to confirm the operator with a sign-in, and
 * the attempt its outcome is reported under. `null` when the provider cannot
 * be signed in to right now.
 */
export const startReauthenticationAction = async (
  provider: SignInProvider
): Promise<{ attempt: string; url: string } | null> => {
  await assertSameOrigin();
  const parsed = z.enum(SIGN_IN_PROVIDERS).safeParse(provider);

  if (!parsed.success) {
    return null;
  }

  const accessToken = await requirePlatformSession();
  const attempt = randomUUID();

  const url = await startProviderSignIn(parsed.data, {
    accessToken,
    attempt,
    intent: "reauthenticate",
  });

  return url ? { attempt, url } : null;
};
