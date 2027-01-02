/**
 * The console's side of the operator second factor.
 *
 * Every call here presents a code or a passkey, and the API answers a refused
 * one with `unauthenticated` — the same code a rejected session gets. The two
 * are told apart by the `MFA_INVALID_CODE` / `MFA_PASSKEY_REFUSED` /
 * `MFA_LOCKED` reason the server attaches: without it a mistyped digit would
 * sign the operator out, which is exactly what the re-authentication flow
 * exists to avoid.
 */

import { rpcErrorMessage } from "@publira/api-client/error-messages";
import type { RpcErrorMessageOverrides } from "@publira/api-client/error-messages";
import {
  Code,
  isRpcError,
  isUnauthenticatedRpcError,
  rethrowUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  RPC_ERROR_REASON,
  rpcErrorHasReason,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import type { CachedRead } from "@publira/utils/cached-read";
import { dropFailedCacheEntry } from "@publira/utils/cached-read";
import { cacheLife, cacheTag } from "next/cache";

import {
  apiClient,
  buildClientAddressHeaders,
  buildSessionHeaders,
} from "./api-client";
import { OUTSIDE_CHANGE_CACHE_LIFE } from "./cached-read";
import { getMessagesFor } from "./messages";
import { resolveAccessToken } from "./session";
import { toPlatformSession } from "./session-cookie";
import type { PlatformSession } from "./session-cookie";

/** A passkey the signed-in operator registered for the console. */
export interface PlatformPasskey {
  id: string;
  /** Empty until its owner names it. */
  name: string;
  /** RFC 3339, as the API answered it. */
  createdAt: string;
  /** RFC 3339, or empty until it first answers a sign-in. */
  lastUsedAt: string;
}

export interface PlatformMfaStatus {
  /** The TOTP authenticator is confirmed. A passkey does not set it. */
  enabled: boolean;
  /**
   * Oldest first, or `null` while the console cannot use passkeys, as
   * {@link listPlatformPasskeys} answers it.
   */
  passkeys: PlatformPasskey[] | null;
  /** Shared by the authenticator and every passkey. */
  remainingRecoveryCodes: number;
  required: boolean;
}

export type GetPlatformMfaStatusResult =
  | { ok: true; status: PlatformMfaStatus }
  | { ok: false; requiresSignIn: boolean };

export type PlatformMfaVerifyResult =
  | {
      ok: true;
      session: PlatformSession;
      recoveryCodeUsed: boolean;
      remainingRecoveryCodes: number;
    }
  | { ok: false; message: string; challengeExpired: boolean };

export type PlatformMfaEnrollmentStartResult =
  | { ok: true; otpauthUri: string; secret: string }
  | { ok: false; message: string; challengeExpired: boolean };

export type PlatformMfaEnrollmentConfirmResult =
  | {
      ok: true;
      recoveryCodes: string[];
      /** Set only when a challenge finished the sign-in rather than a session. */
      session: PlatformSession | null;
    }
  | { ok: false; message: string; challengeExpired: boolean };

export type PlatformPasskeyCeremonyStartResult =
  | {
      ok: true;
      /**
       * The options the browser's ceremony takes, as the API serialized them
       * for `PublicKeyCredential.parse*OptionsFromJSON`.
       */
      optionsJson: string;
    }
  | { ok: false; message: string; challengeExpired: boolean };

/** A ceremony the signed-in operator begins, which has no challenge to expire. */
export type PlatformPasskeyConfirmationStartResult =
  | { ok: true; optionsJson: string }
  | { ok: false; message: string };

export type PlatformPasskeyVerifyResult =
  | { ok: true; session: PlatformSession }
  | { ok: false; message: string; challengeExpired: boolean };

export type PlatformPasskeyRegistrationResult =
  | {
      ok: true;
      /** The stored passkey, for naming it once the ceremony is over. */
      passkeyId: string;
      /** Empty when the account already held unused recovery codes. */
      recoveryCodes: string[];
      /** Set only when a challenge finished the sign-in rather than a session. */
      session: PlatformSession | null;
    }
  | { ok: false; message: string; challengeExpired: boolean };

export type PlatformMfaDisableResult =
  | { ok: true }
  | { ok: false; message: string };

export type PlatformPasskeyChangeResult =
  | { ok: true }
  | { ok: false; message: string };

export type PlatformMfaRecoveryCodesResult =
  | { ok: true; recoveryCodes: string[] }
  | { ok: false; message: string };

/**
 * Proof that a signed-in operator still holds one of its factors, which the
 * API asks for before the account adds a factor or removes one. At most one
 * of the two is set, and neither for an account with no factor yet.
 */
export interface PlatformMfaConfirmation {
  /** A code from the authenticator app, or a recovery code. */
  code: string;
  /** An assertion made over {@link beginPlatformPasskeyConfirmation}. */
  passkeyCredentialJson: string;
}

/**
 * The wording for a refused code, or `null` when the failure was not about the
 * code at all.
 *
 * Read before anything classifies the error by `Code` alone: the reason is the
 * only thing separating "that code is wrong" from "your session is gone".
 */
const mfaCodeRejectionMessage = async (
  cause: unknown,
  locale: Locale
): Promise<string | null> => {
  const t = await getMessagesFor(locale);

  if (rpcErrorHasReason(cause, RPC_ERROR_REASON.mfaLocked)) {
    return t("platform.auth.mfa.errors.locked");
  }

  if (rpcErrorHasReason(cause, RPC_ERROR_REASON.mfaInvalidCode)) {
    return t("platform.auth.mfa.errors.invalid_code");
  }

  return null;
};

/**
 * The state of the factor an MFA call requires: enrollment needs it off,
 * everything else needs it on.
 */
type MfaRequirement = "disabled" | "enabled";

/**
 * Which copy stands in for a failure with no wording of its own: the
 * operation's own generic message, and what a failed precondition means for
 * this particular call.
 */
const mfaFailureCopy = async (
  locale: Locale,
  requires: MfaRequirement
): Promise<{ fallback: string; precondition: string }> => {
  const t = await getMessagesFor(locale);

  return requires === "disabled"
    ? {
        fallback: t("platform.auth.mfa.enroll_failed"),
        precondition: t("platform.auth.mfa.errors.already_enabled"),
      }
    : {
        fallback: t("platform.auth.mfa.verify_failed"),
        precondition: t("platform.auth.mfa.errors.not_enabled"),
      };
};

/**
 * Wording for a failure on an RPC the *session* authorized.
 *
 * A refused code stays a form message; anything else that says the session is
 * unusable is rethrown, so `withPlatformSessionReauth()` turns it into the
 * sign-in redirect rather than a dead end next to the code field.
 */
const sessionMfaFailureMessage = async (
  cause: unknown,
  locale: Locale,
  requires: MfaRequirement
): Promise<string> => {
  const rejected = await mfaCodeRejectionMessage(cause, locale);

  if (rejected) {
    return rejected;
  }

  rethrowUnauthenticatedRpcError(cause);
  rethrowUnclassifiedRpcError(cause);

  const copy = await mfaFailureCopy(locale, requires);

  return rpcErrorMessage(cause, copy.fallback, {
    locale,
    overrides: { precondition: copy.precondition },
  });
};

/**
 * Whether the half-finished sign-in a challenge token stands for cannot be
 * finished any more: it ran out, or the console's password sign-in was turned
 * off since the password was taken.
 */
const isChallengeOver = (cause: unknown): boolean =>
  isUnauthenticatedRpcError(cause) ||
  rpcErrorHasReason(cause, RPC_ERROR_REASON.passwordSignInDisabled);

/**
 * Wording for a failure on an RPC a *challenge token* authorized.
 *
 * There is no session to re-authenticate here, so an `unauthenticated` that is
 * not about the code means the half-finished sign-in is over; the screen reports
 * that and sends the operator back to `/login`.
 */
const challengeMfaFailure = async (
  cause: unknown,
  locale: Locale,
  requires: MfaRequirement
): Promise<{ message: string; challengeExpired: boolean }> => {
  const rejected = await mfaCodeRejectionMessage(cause, locale);

  if (rejected) {
    return { challengeExpired: false, message: rejected };
  }

  const t = await getMessagesFor(locale);

  if (isChallengeOver(cause)) {
    return {
      challengeExpired: true,
      message: t("platform.auth.mfa.errors.expired"),
    };
  }

  rethrowUnclassifiedRpcError(cause);
  const copy = await mfaFailureCopy(locale, requires);

  return {
    challengeExpired: false,
    message: rpcErrorMessage(cause, copy.fallback, {
      locale,
      overrides: { precondition: copy.precondition },
    }),
  };
};

/**
 * Whether the server answering this console has no passkeys to offer it: one
 * that was not told the address the console is opened at, or one of the
 * release before this console's, which has none of their RPCs.
 */
export const arePasskeysUnavailable = (cause: unknown): boolean =>
  isRpcError(cause, Code.Unimplemented) ||
  rpcErrorHasReason(cause, RPC_ERROR_REASON.passkeysNotConfigured);

/**
 * Wording for a failure on a passkey RPC a *challenge token* authorized.
 *
 * A refused assertion counts toward the same lock a wrong code does, so the
 * lock is read first. Each ceremony has refusals of its own: answering with a
 * passkey the account no longer holds, and registering one it already does.
 * An `unauthenticated` with no reason is the challenge running out, as it is
 * for a code.
 */
const challengePasskeyFailure = async (
  cause: unknown,
  locale: Locale,
  ceremony: "registration" | "verification"
): Promise<{ message: string; challengeExpired: boolean }> => {
  const t = await getMessagesFor(locale);

  if (rpcErrorHasReason(cause, RPC_ERROR_REASON.mfaLocked)) {
    return {
      challengeExpired: false,
      message: t("platform.auth.mfa.errors.locked"),
    };
  }

  if (rpcErrorHasReason(cause, RPC_ERROR_REASON.mfaPasskeyRefused)) {
    return {
      challengeExpired: false,
      message:
        ceremony === "verification"
          ? t("platform.auth.mfa.errors.passkey_refused")
          : t("platform.auth.mfa.errors.passkey_registration_refused"),
    };
  }

  if (isChallengeOver(cause)) {
    return {
      challengeExpired: true,
      message: t("platform.auth.mfa.errors.expired"),
    };
  }

  if (ceremony === "registration" && arePasskeysUnavailable(cause)) {
    return {
      challengeExpired: false,
      message: t("platform.auth.mfa.errors.passkeys_unavailable"),
    };
  }

  rethrowUnclassifiedRpcError(cause);

  return {
    challengeExpired: false,
    message:
      ceremony === "verification"
        ? rpcErrorMessage(cause, t("platform.auth.mfa.passkey_failed"), {
            locale,
            overrides: {
              precondition: t(
                "platform.auth.mfa.errors.passkey_not_registered"
              ),
            },
          })
        : rpcErrorMessage(cause, t("platform.auth.mfa.enroll_failed"), {
            locale,
            overrides: {
              conflict: t(
                "platform.auth.mfa.errors.passkey_already_registered"
              ),
            },
          }),
  };
};

/**
 * Wording for a failure on a passkey RPC the *session* authorized.
 *
 * The one refusal with a reason of its own is a registration the API could
 * not verify. Anything that says the session is unusable is rethrown for
 * `withPlatformSessionReauth()`, as it is for a code, and every other category
 * takes the operation's own wording from `overrides` or `fallback`.
 */
const sessionPasskeyFailureMessage = async (
  cause: unknown,
  locale: Locale,
  fallback: string,
  overrides: RpcErrorMessageOverrides
): Promise<string> => {
  const t = await getMessagesFor(locale);

  if (rpcErrorHasReason(cause, RPC_ERROR_REASON.mfaPasskeyRefused)) {
    return t("platform.auth.mfa.errors.passkey_registration_refused");
  }

  rethrowUnauthenticatedRpcError(cause);
  rethrowUnclassifiedRpcError(cause);

  return rpcErrorMessage(cause, fallback, { locale, overrides });
};

/**
 * Wording for a refused passkey confirmation the *session* authorized.
 *
 * A refused assertion is `unauthenticated`, as a rejected session is, so its
 * reason is read before anything rethrows the error for
 * `withPlatformSessionReauth()`: without it a passkey the console did not accept
 * would sign the operator out. An account left with no passkey to confirm
 * with is the failed precondition.
 */
const sessionPasskeyConfirmationFailureMessage = async (
  cause: unknown,
  locale: Locale
): Promise<string> => {
  const t = await getMessagesFor(locale);

  if (rpcErrorHasReason(cause, RPC_ERROR_REASON.mfaLocked)) {
    return t("platform.auth.mfa.errors.locked");
  }

  if (rpcErrorHasReason(cause, RPC_ERROR_REASON.mfaPasskeyRefused)) {
    return t("platform.auth.mfa.errors.passkey_refused");
  }

  rethrowUnauthenticatedRpcError(cause);
  rethrowUnclassifiedRpcError(cause);

  return rpcErrorMessage(cause, t("platform.auth.mfa.passkey_failed"), {
    locale,
    overrides: {
      precondition: t(
        "platform.settings.mfa.errors.regenerate_passkey_missing"
      ),
    },
  });
};

/**
 * Wording for a refused confirmation, or `null` when the failure was not about
 * the confirmation at all.
 *
 * A refused assertion is `unauthenticated`, as a rejected session is, so this
 * is read before anything rethrows the error for `withPlatformSessionReauth()`.
 * A registration whose new credential did not verify carries the same reason
 * as `invalid_argument`, which is the registration's own refusal and is left
 * to the caller.
 */
export const confirmationRejectionMessage = async (
  cause: unknown,
  locale: Locale
): Promise<string | null> => {
  const rejected = await mfaCodeRejectionMessage(cause, locale);

  if (rejected) {
    return rejected;
  }

  if (
    rpcErrorHasReason(cause, RPC_ERROR_REASON.mfaPasskeyRefused) &&
    isUnauthenticatedRpcError(cause)
  ) {
    const t = await getMessagesFor(locale);

    return t("platform.auth.mfa.errors.passkey_refused");
  }

  return null;
};

/**
 * Tag the account screen's cached status read carries, so `updateTag` in a
 * Server Action shows a factor being added or removed in the same session
 * instead of leaving the previous state in the private cache. `publiractl`
 * resets an operator's factors without this console, so the read also declares
 * `OUTSIDE_CHANGE_CACHE_LIFE`.
 */
export const PLATFORM_MFA_STATUS_CACHE_TAG = "platform-mfa-status";

/**
 * The passkeys of the operator `accessToken` signed in, or `null` when the
 * server has none to offer. Any other failure is thrown.
 */
export const listPlatformPasskeys = async (
  accessToken: string
): Promise<PlatformPasskey[] | null> => {
  try {
    const { passkeys } = await apiClient.auth.listPasskeys(
      {},
      buildSessionHeaders(accessToken)
    );

    return passkeys.map(({ createdAt, id, lastUsedAt, name }) => ({
      createdAt,
      id,
      lastUsedAt,
      name,
    }));
  } catch (error) {
    if (arePasskeysUnavailable(error)) {
      return null;
    }

    throw error;
  }
};

const getPlatformMfaStatusForSession = async (
  token: string
): Promise<CachedRead<GetPlatformMfaStatusResult>> => {
  "use cache: private";

  cacheTag(PLATFORM_MFA_STATUS_CACHE_TAG);
  cacheLife(OUTSIDE_CHANGE_CACHE_LIFE);

  if (!token) {
    dropFailedCacheEntry();

    return { ok: false, requiresSignIn: true };
  }

  try {
    const [response, passkeys] = await Promise.all([
      apiClient.auth.getMfaStatus({}, buildSessionHeaders(token)),
      listPlatformPasskeys(token),
    ]);

    return {
      ok: true,
      status: {
        passkeys,
        enabled: response.enabled,
        remainingRecoveryCodes: response.remainingRecoveryCodes,
        required: response.required,
      },
    };
  } catch (error) {
    if (isUnauthenticatedRpcError(error)) {
      dropFailedCacheEntry();

      return { ok: false, requiresSignIn: true };
    }

    // Any other failure is the error screen, thrown by the caller. Only the
    // verdict crosses the cache boundary, so the cause is logged here, where
    // the error is still whole.
    console.warn("[web-platform] getPlatformMfaStatus failed", error);
    dropFailedCacheEntry();

    return { ok: false, requiresSignIn: false, unexpected: true };
  }
};

/**
 * The signed-in operator's second factors — the authenticator app's status
 * and the passkeys, read together because one card shows both — or a
 * rejected session. Any other failure reaches the error boundary: the account
 * screen has no copy for a status it could not read.
 */
export const getPlatformMfaStatus =
  async (): Promise<GetPlatformMfaStatusResult> => {
    const { unexpected, ...result } = await getPlatformMfaStatusForSession(
      await resolveAccessToken()
    );

    if (unexpected) {
      throw new Error("The second factor's status could not be read.");
    }

    return result;
  };

export const verifyPlatformMfa = async (
  challengeToken: string,
  code: string,
  locale: Locale
): Promise<PlatformMfaVerifyResult> => {
  const t = await getMessagesFor(locale);

  try {
    const response = await apiClient.auth.verifyMfa(
      { challengeToken, code },
      await buildClientAddressHeaders()
    );

    const session = toPlatformSession(
      response.accessToken?.token,
      response.accessToken?.expiresAt
    );

    if (!session) {
      return {
        challengeExpired: false,
        message: t("platform.auth.mfa.verify_failed"),
        ok: false,
      };
    }

    return {
      ok: true,
      recoveryCodeUsed: response.recoveryCodeUsed,
      remainingRecoveryCodes: response.remainingRecoveryCodes,
      session,
    };
  } catch (error) {
    return {
      ...(await challengeMfaFailure(error, locale, "enabled")),
      ok: false,
    };
  }
};

/**
 * Begin an enrollment, for an operator who chose to and for one the platform
 * policy is holding at the sign-in screen until they do.
 *
 * `challengeToken` is what separates the two: empty means a signed-in
 * operator, identified by its session.
 */
export const startPlatformMfaEnrollment = async (
  challengeToken: string,
  locale: Locale,
  confirmation?: PlatformMfaConfirmation
): Promise<PlatformMfaEnrollmentStartResult> => {
  const t = await getMessagesFor(locale);
  const sessionToken = challengeToken ? "" : await resolveAccessToken();

  try {
    const response = challengeToken
      ? await apiClient.auth.startMfaEnrollment(
          { challengeToken },
          await buildClientAddressHeaders()
        )
      : await apiClient.auth.startMfaEnrollment(
          { confirmation, challengeToken: "" },
          buildSessionHeaders(sessionToken)
        );

    const secret = response.secret.trim();
    const otpauthUri = response.otpauthUri.trim();

    if (!(secret && otpauthUri)) {
      return {
        challengeExpired: false,
        message: t("platform.auth.mfa.enroll_failed"),
        ok: false,
      };
    }

    return { ok: true, otpauthUri, secret };
  } catch (error) {
    if (challengeToken) {
      return {
        ...(await challengeMfaFailure(error, locale, "disabled")),
        ok: false,
      };
    }

    return {
      challengeExpired: false,
      message:
        (await confirmationRejectionMessage(error, locale)) ??
        (await sessionMfaFailureMessage(error, locale, "disabled")),
      ok: false,
    };
  }
};

export const confirmPlatformMfaEnrollment = async (
  challengeToken: string,
  code: string,
  locale: Locale
): Promise<PlatformMfaEnrollmentConfirmResult> => {
  const sessionToken = challengeToken ? "" : await resolveAccessToken();

  try {
    const response = challengeToken
      ? await apiClient.auth.confirmMfaEnrollment(
          { challengeToken, code },
          await buildClientAddressHeaders()
        )
      : await apiClient.auth.confirmMfaEnrollment(
          { code, challengeToken: "" },
          buildSessionHeaders(sessionToken)
        );

    return {
      ok: true,
      recoveryCodes: response.recoveryCodes,
      session: toPlatformSession(
        response.accessToken?.token,
        response.accessToken?.expiresAt
      ),
    };
  } catch (error) {
    if (challengeToken) {
      return {
        ...(await challengeMfaFailure(error, locale, "disabled")),
        ok: false,
      };
    }

    return {
      challengeExpired: false,
      message: await sessionMfaFailureMessage(error, locale, "disabled"),
      ok: false,
    };
  }
};

export const disablePlatformMfa = async (
  code: string,
  locale: Locale
): Promise<PlatformMfaDisableResult> => {
  const sessionToken = await resolveAccessToken();

  try {
    await apiClient.auth.disableMfa(
      { code },
      buildSessionHeaders(sessionToken)
    );

    return { ok: true };
  } catch (error) {
    // The platform started requiring the factor, or the last passkey went,
    // after the page was drawn.
    if (rpcErrorHasReason(error, RPC_ERROR_REASON.mfaLastRequiredFactor)) {
      const t = await getMessagesFor(locale);

      return {
        message: t("platform.settings.mfa.errors.disable_required"),
        ok: false,
      };
    }

    return {
      message: await sessionMfaFailureMessage(error, locale, "enabled"),
      ok: false,
    };
  }
};

/**
 * Replace the signed-in operator's recovery codes, proved with a code from the
 * authenticator or with an assertion one of its passkeys made over a ceremony
 * {@link beginPlatformPasskeyConfirmation} began.
 */
export const regeneratePlatformMfaRecoveryCodes = async (
  proof: { code: string } | { passkeyCredentialJson: string },
  locale: Locale
): Promise<PlatformMfaRecoveryCodesResult> => {
  const sessionToken = await resolveAccessToken();

  try {
    const response = await apiClient.auth.regenerateMfaRecoveryCodes(
      { ...proof },
      buildSessionHeaders(sessionToken)
    );

    return { ok: true, recoveryCodes: response.recoveryCodes };
  } catch (error) {
    return {
      message:
        "code" in proof
          ? await sessionMfaFailureMessage(error, locale, "enabled")
          : await sessionPasskeyConfirmationFailureMessage(error, locale),
      ok: false,
    };
  }
};

/**
 * Start confirming a recovery-code regeneration, or a change to the account's
 * factors, with one of the signed-in operator's passkeys.
 */
export const beginPlatformPasskeyConfirmation = async (
  locale: Locale
): Promise<PlatformPasskeyConfirmationStartResult> => {
  const sessionToken = await resolveAccessToken();

  try {
    const response = await apiClient.auth.beginPasskeyConfirmation(
      {},
      buildSessionHeaders(sessionToken)
    );

    return { ok: true, optionsJson: response.requestOptionsJson };
  } catch (error) {
    return {
      message: await sessionPasskeyConfirmationFailureMessage(error, locale),
      ok: false,
    };
  }
};

/** Start answering a verify challenge with one of the account's passkeys. */
export const beginPlatformPasskeyVerification = async (
  challengeToken: string,
  locale: Locale
): Promise<PlatformPasskeyCeremonyStartResult> => {
  try {
    const response = await apiClient.auth.beginPasskeyVerification(
      { challengeToken },
      await buildClientAddressHeaders()
    );

    return { ok: true, optionsJson: response.requestOptionsJson };
  } catch (error) {
    return {
      ...(await challengePasskeyFailure(error, locale, "verification")),
      ok: false,
    };
  }
};

/** Exchange a verify challenge and the assertion the browser made for a session. */
export const finishPlatformPasskeyVerification = async (
  challengeToken: string,
  credentialJson: string,
  locale: Locale
): Promise<PlatformPasskeyVerifyResult> => {
  const t = await getMessagesFor(locale);

  try {
    const response = await apiClient.auth.finishPasskeyVerification(
      { challengeToken, credentialJson },
      await buildClientAddressHeaders()
    );

    const session = toPlatformSession(
      response.accessToken?.token,
      response.accessToken?.expiresAt
    );

    if (!session) {
      return {
        challengeExpired: false,
        message: t("platform.auth.mfa.passkey_failed"),
        ok: false,
      };
    }

    return { ok: true, session };
  } catch (error) {
    return {
      ...(await challengePasskeyFailure(error, locale, "verification")),
      ok: false,
    };
  }
};

/**
 * Wording for a refused registration the session authorized: the account
 * already holding the credential is the one refusal with copy of its own.
 */
const sessionPasskeyRegistrationFailure = async (
  cause: unknown,
  locale: Locale
): Promise<{ message: string; challengeExpired: boolean }> => {
  const t = await getMessagesFor(locale);

  return {
    challengeExpired: false,
    message: await sessionPasskeyFailureMessage(
      cause,
      locale,
      t("platform.settings.mfa.passkey_add_failed"),
      { conflict: t("platform.auth.mfa.errors.passkey_already_registered") }
    ),
  };
};

/**
 * Start registering a passkey, for an operator the platform policy is holding
 * at the sign-in screen until they enroll a second factor and for a signed-in
 * one adding a passkey from their account settings.
 *
 * `challengeToken` is what separates the two, as it is for
 * {@link startPlatformMfaEnrollment}: empty means the signed-in operator.
 */
export const beginPlatformPasskeyRegistration = async (
  challengeToken: string,
  locale: Locale
): Promise<PlatformPasskeyCeremonyStartResult> => {
  const sessionToken = challengeToken ? "" : await resolveAccessToken();

  try {
    const response = challengeToken
      ? await apiClient.auth.beginPasskeyRegistration(
          { challengeToken },
          await buildClientAddressHeaders()
        )
      : await apiClient.auth.beginPasskeyRegistration(
          { challengeToken: "" },
          buildSessionHeaders(sessionToken)
        );

    return { ok: true, optionsJson: response.creationOptionsJson };
  } catch (error) {
    return {
      ...(challengeToken
        ? await challengePasskeyFailure(error, locale, "registration")
        : await sessionPasskeyRegistrationFailure(error, locale)),
      ok: false,
    };
  }
};

/**
 * Store the passkey the browser created. Under an enroll challenge it finishes
 * the sign-in the challenge was holding, as confirming an authenticator does; a
 * signed-in operator who already holds a factor sends `confirmation`.
 */
export const finishPlatformPasskeyRegistration = async (
  challengeToken: string,
  credentialJson: string,
  locale: Locale,
  confirmation?: PlatformMfaConfirmation
): Promise<PlatformPasskeyRegistrationResult> => {
  const sessionToken = challengeToken ? "" : await resolveAccessToken();

  try {
    const response = challengeToken
      ? await apiClient.auth.finishPasskeyRegistration(
          { challengeToken, credentialJson, name: "" },
          await buildClientAddressHeaders()
        )
      : await apiClient.auth.finishPasskeyRegistration(
          {
            confirmation,
            credentialJson,
            challengeToken: "",
            name: "",
          },
          buildSessionHeaders(sessionToken)
        );

    return {
      ok: true,
      passkeyId: response.passkey?.id ?? "",
      recoveryCodes: response.recoveryCodes,
      session: toPlatformSession(
        response.accessToken?.token,
        response.accessToken?.expiresAt
      ),
    };
  } catch (error) {
    if (challengeToken) {
      return {
        ...(await challengePasskeyFailure(error, locale, "registration")),
        ok: false,
      };
    }

    const rejected = await confirmationRejectionMessage(error, locale);

    return {
      ...(rejected
        ? { challengeExpired: false, message: rejected }
        : await sessionPasskeyRegistrationFailure(error, locale)),
      ok: false,
    };
  }
};

/** Name one of the signed-in operator's passkeys; an empty name clears it. */
export const renamePlatformPasskey = async (
  id: string,
  name: string,
  locale: Locale
): Promise<PlatformPasskeyChangeResult> => {
  const [t, sessionToken] = await Promise.all([
    getMessagesFor(locale),
    resolveAccessToken(),
  ]);

  try {
    await apiClient.auth.renamePasskey(
      { id, name },
      buildSessionHeaders(sessionToken)
    );

    return { ok: true };
  } catch (error) {
    return {
      message: await sessionPasskeyFailureMessage(
        error,
        locale,
        t("platform.settings.mfa.passkey_rename_failed"),
        {
          "invalid-argument": t(
            "platform.settings.mfa.validation.passkey_name_too_long"
          ),
          "not-found": t("platform.settings.mfa.validation.passkey_not_found"),
        }
      ),
      ok: false,
    };
  }
};

/**
 * Remove one of the signed-in operator's passkeys, proved by `confirmation`.
 * The API refuses the last second factor of an operator the platform requires
 * one of.
 */
export const deletePlatformPasskey = async (
  id: string,
  confirmation: PlatformMfaConfirmation,
  locale: Locale
): Promise<PlatformPasskeyChangeResult> => {
  const [t, sessionToken] = await Promise.all([
    getMessagesFor(locale),
    resolveAccessToken(),
  ]);

  try {
    await apiClient.auth.deletePasskey(
      { confirmation, id },
      buildSessionHeaders(sessionToken)
    );

    return { ok: true };
  } catch (error) {
    const rejected = await confirmationRejectionMessage(error, locale);

    if (rejected) {
      return { message: rejected, ok: false };
    }

    if (rpcErrorHasReason(error, RPC_ERROR_REASON.mfaLastRequiredFactor)) {
      return {
        message: t("platform.settings.mfa.errors.passkey_last_factor"),
        ok: false,
      };
    }

    return {
      message: await sessionPasskeyFailureMessage(
        error,
        locale,
        t("platform.settings.mfa.passkey_remove_failed"),
        { "not-found": t("platform.settings.mfa.validation.passkey_not_found") }
      ),
      ok: false,
    };
  }
};
