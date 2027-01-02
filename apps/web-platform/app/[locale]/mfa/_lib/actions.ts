"use server";

import type { Locale } from "@publira/i18n";
import type * as ActionForm from "@publira/ui-components/action-form";
import { toQrCodePath } from "@publira/ui-components/qr-code";
import { updateTag } from "next/cache";
import { redirect } from "next/navigation";

import { platformAuditLogsCacheTag } from "#lib/audit-logs";
import {
  mfaCodeFormSchema,
  passkeyCredentialFormSchema,
} from "#lib/auth-input";
import { buildLoginPath } from "#lib/auth-shared";
import { assertSameOrigin } from "#lib/csrf";
import { getPlatformLocale } from "#lib/locale";
import { getMessagesFor } from "#lib/messages";
import {
  beginPlatformPasskeyRegistration,
  beginPlatformPasskeyVerification,
  confirmPlatformMfaEnrollment,
  finishPlatformPasskeyRegistration,
  finishPlatformPasskeyVerification,
  PLATFORM_MFA_STATUS_CACHE_TAG,
  startPlatformMfaEnrollment,
  verifyPlatformMfa,
} from "#lib/mfa";
import type { PlatformPasskeyCeremonyStartResult } from "#lib/mfa";
import type {
  MfaEnrollmentConfirmState,
  MfaEnrollmentStartState,
  MfaVerifyState,
  PasskeyCeremonyStartState,
} from "#lib/mfa-action-state";
import {
  clearMfaChallenge,
  finishMfaChallenge,
  readMfaChallenge,
} from "#lib/mfa-challenge";
import type { MfaChallenge, MfaChallengeKindName } from "#lib/mfa-challenge";
import { writePlatformSessionCookie } from "#lib/session-cookie";
import type { PlatformSession } from "#lib/session-cookie";

/**
 * The challenge this Action is spending.
 *
 * A submission with no challenge behind it — the cookie ran out, or was
 * already spent — has nothing left to finish, so it goes back to the sign-in
 * screen rather than reporting a form error the operator cannot act on.
 */
const requireChallenge = async (
  kind: MfaChallengeKindName
): Promise<MfaChallenge> => {
  const challenge = await readMfaChallenge();

  if (!challenge || challenge.kind !== kind) {
    redirect(buildLoginPath(challenge?.nextPath, { revoked: true }));
  }

  return challenge;
};

/** End a challenge the API no longer honours, and go back to the sign-in screen. */
const abandonChallenge = async (challenge: MfaChallenge): Promise<never> => {
  await clearMfaChallenge();
  redirect(buildLoginPath(challenge.nextPath, { revoked: true }));
};

const parseCode = async (
  formData: FormData,
  locale: Locale
): Promise<{ code: string } | { message: string }> => {
  const t = await getMessagesFor(locale);
  const parsed = mfaCodeFormSchema.safeParse(formData.get("code"));

  if (!parsed.success) {
    return { message: t("platform.auth.mfa.validation.code_required") };
  }

  return { code: parsed.data };
};

/**
 * The credential the browser's ceremony produced. A submission without one
 * did not come from the passkey form, so it is reported the way a ceremony
 * that failed in the browser is.
 */
const parseCredential = async (
  formData: FormData,
  locale: Locale
): Promise<{ credentialJson: string } | { message: string }> => {
  const t = await getMessagesFor(locale);

  const parsed = passkeyCredentialFormSchema.safeParse(
    formData.get("credential")
  );

  if (!parsed.success) {
    return { message: t("platform.auth.mfa.passkey_failed") };
  }

  return { credentialJson: parsed.data };
};

/**
 * The options a ceremony was begun with, handed to the browser, or the
 * reason it could not begin. A challenge the API no longer honours goes back
 * to the sign-in screen, as it does for a code.
 */
const toCeremonyStartState = async (
  challenge: MfaChallenge,
  result: PlatformPasskeyCeremonyStartResult
): Promise<PasskeyCeremonyStartState> => {
  if (!result.ok) {
    if (result.challengeExpired) {
      await abandonChallenge(challenge);
    }

    return { message: result.message, ok: false };
  }

  return { message: "", ok: true, optionsJson: result.optionsJson };
};

/**
 * Clear the reads a passkey sent to the API may have changed, whatever it came
 * to: the audit log records a refused one as well, and the account settings
 * list when each passkey was last used.
 */
const clearPasskeyReads = (): void => {
  updateTag(platformAuditLogsCacheTag);
  updateTag(PLATFORM_MFA_STATUS_CACHE_TAG);
};

/**
 * Take the session the second factor earned, reporting a console-side failure
 * as a message rather than throwing away a step that cannot be repeated.
 */
const storeSession = async (session: PlatformSession): Promise<boolean> => {
  try {
    await writePlatformSessionCookie(session);

    return true;
  } catch (error) {
    // Sealing or writing the cookie broke; the reason is only in the log.
    console.error("[web-platform] mfa session cookie seal failed", error);

    return false;
  }
};

export const verifyMfaAction = async (
  _prevState: MfaVerifyState,
  formData: FormData
): Promise<MfaVerifyState> => {
  await assertSameOrigin();
  const challenge = await requireChallenge("verify");
  const locale = await getPlatformLocale();

  const [t, parsed] = await Promise.all([
    getMessagesFor(locale),
    parseCode(formData, locale),
  ]);

  if ("message" in parsed) {
    return { message: parsed.message, ok: false };
  }

  const result = await verifyPlatformMfa(
    challenge.challengeToken,
    parsed.code,
    locale
  );

  // The audit log records the attempt whatever it came to.
  updateTag(platformAuditLogsCacheTag);

  if (!result.ok) {
    if (result.challengeExpired) {
      await abandonChallenge(challenge);
    }

    return { message: result.message, ok: false };
  }

  const stored = await storeSession(result.session);

  if (!stored) {
    return {
      message: t("platform.auth.login.processing_failed"),
      ok: false,
    };
  }

  // A recovery code is one the operator can never use again, so the screen
  // says so and offers the way back to a full set before moving on.
  if (result.recoveryCodeUsed) {
    await finishMfaChallenge(challenge);

    return {
      message: t("platform.auth.mfa.recovery_used_description", {
        count: result.remainingRecoveryCodes,
      }),
      ok: true,
    };
  }

  await clearMfaChallenge();
  redirect(challenge.nextPath);
};

/**
 * The first half of answering a verify challenge with a passkey. The browser
 * runs the ceremony with what this answers and hands the result to
 * {@link finishPasskeyVerificationAction}.
 */
export const beginPasskeyVerificationAction =
  async (): Promise<PasskeyCeremonyStartState> => {
    await assertSameOrigin();
    const challenge = await requireChallenge("verify");
    const locale = await getPlatformLocale();

    return toCeremonyStartState(
      challenge,
      await beginPlatformPasskeyVerification(challenge.challengeToken, locale)
    );
  };

/**
 * Exchange the assertion the browser made for the session. A passkey spends
 * no recovery code, so there is nothing for `/mfa` to say afterwards and the
 * sign-in goes straight on, as an authenticator code's does.
 */
export const finishPasskeyVerificationAction = async (
  formData: FormData
): Promise<ActionForm.State> => {
  await assertSameOrigin();
  const challenge = await requireChallenge("verify");
  const locale = await getPlatformLocale();

  const [t, parsed] = await Promise.all([
    getMessagesFor(locale),
    parseCredential(formData, locale),
  ]);

  if ("message" in parsed) {
    return { message: parsed.message, ok: false };
  }

  const result = await finishPlatformPasskeyVerification(
    challenge.challengeToken,
    parsed.credentialJson,
    locale
  );

  clearPasskeyReads();

  if (!result.ok) {
    if (result.challengeExpired) {
      await abandonChallenge(challenge);
    }

    return { message: result.message, ok: false };
  }

  const stored = await storeSession(result.session);

  if (!stored) {
    return {
      message: t("platform.auth.login.processing_failed"),
      ok: false,
    };
  }

  await clearMfaChallenge();
  redirect(challenge.nextPath);
};

export const startMfaEnrollmentAction = async (
  _prevState: MfaEnrollmentStartState,
  _formData: FormData
): Promise<MfaEnrollmentStartState> => {
  await assertSameOrigin();
  const challenge = await requireChallenge("enroll");
  const locale = await getPlatformLocale();

  const result = await startPlatformMfaEnrollment(
    challenge.challengeToken,
    locale
  );

  if (!result.ok) {
    if (result.challengeExpired) {
      await abandonChallenge(challenge);
    }

    return { message: result.message, ok: false };
  }

  return {
    message: "",
    ok: true,
    qr: toQrCodePath(result.otpauthUri),
    secret: result.secret,
  };
};

export const confirmMfaEnrollmentAction = async (
  _prevState: MfaEnrollmentConfirmState,
  formData: FormData
): Promise<MfaEnrollmentConfirmState> => {
  await assertSameOrigin();
  const challenge = await requireChallenge("enroll");
  const locale = await getPlatformLocale();
  const parsed = await parseCode(formData, locale);

  if ("message" in parsed) {
    return { message: parsed.message, ok: false };
  }

  const result = await confirmPlatformMfaEnrollment(
    challenge.challengeToken,
    parsed.code,
    locale
  );

  // The audit log records the attempt whatever it came to.
  updateTag(platformAuditLogsCacheTag);

  if (!result.ok) {
    if (result.challengeExpired) {
      await abandonChallenge(challenge);
    }

    return { message: result.message, ok: false };
  }

  const signedIn = result.session ? await storeSession(result.session) : false;
  await finishMfaChallenge(challenge);

  return {
    message: "",
    ok: true,
    recoveryCodes: result.recoveryCodes,
    signedIn,
  };
};

/**
 * The first half of enrolling a passkey where the platform requires a
 * second factor. The browser creates the credential with what this answers and hands
 * it to {@link finishPasskeyRegistrationAction}.
 */
export const beginPasskeyRegistrationAction =
  async (): Promise<PasskeyCeremonyStartState> => {
    await assertSameOrigin();
    const challenge = await requireChallenge("enroll");
    const locale = await getPlatformLocale();

    return toCeremonyStartState(
      challenge,
      await beginPlatformPasskeyRegistration(challenge.challengeToken, locale)
    );
  };

/**
 * Store the passkey the browser created. It ends the enrollment the way
 * confirming an authenticator does: the session is taken and the recovery
 * codes it came with are answered for `/mfa` to show once.
 */
export const finishPasskeyRegistrationAction = async (
  formData: FormData
): Promise<MfaEnrollmentConfirmState> => {
  await assertSameOrigin();
  const challenge = await requireChallenge("enroll");
  const locale = await getPlatformLocale();
  const parsed = await parseCredential(formData, locale);

  if ("message" in parsed) {
    return { message: parsed.message, ok: false };
  }

  const result = await finishPlatformPasskeyRegistration(
    challenge.challengeToken,
    parsed.credentialJson,
    locale
  );

  clearPasskeyReads();

  if (!result.ok) {
    if (result.challengeExpired) {
      await abandonChallenge(challenge);
    }

    return { message: result.message, ok: false };
  }

  const signedIn = result.session ? await storeSession(result.session) : false;

  await finishMfaChallenge(challenge);

  return {
    message: "",
    ok: true,
    recoveryCodes: result.recoveryCodes,
    signedIn,
  };
};
