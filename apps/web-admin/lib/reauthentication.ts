/**
 * The console's side of a re-authentication: the operations a session alone
 * does not reach — handing out a role or an API key, pointing the tenant's
 * money, mail, or events elsewhere, a refund, a reader's account — are refused
 * with `REAUTHENTICATION_REQUIRED` until the operator proves again who they
 * are. The proof earns a step-up token, kept in its own cookie and sent beside
 * the session by `stepUpCallOptions`, and the form that was refused is
 * sent again.
 */

import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  rethrowUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  RPC_ERROR_REASON,
  rpcErrorHasFieldViolation,
  rpcErrorHasReason,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import { parseInstant } from "@publira/utils";

import { apiClient, withSessionHeaders } from "./api-client";
import {
  confirmingProviders,
  getMyIdentities,
  hasIdTokenViolation,
} from "./identities";
import { getMessagesFor } from "./messages";
import { confirmationRejectionMessage } from "./mfa";
import type { AdminMfaConfirmation } from "./mfa";
import type { ReauthenticationOutcome } from "./reauthentication-channel";
import { getAccessToken } from "./session";
import type { ConsoleSignInProvider } from "./sign-in-provider";
import { getSignInClients, toIdTokenMessage } from "./sign-in-providers";
import type { ProviderIdToken } from "./sign-in-providers";
import { writeStepUpCookie } from "./step-up";

/** What the operator can prove themselves with. */
export interface ReauthenticationFactors {
  authenticator: boolean;
  passkey: boolean;
  /**
   * False for an operator who accepted their invitation with a provider
   * account and has set no password since.
   */
  password: boolean;
  /** The linked providers that sign them in to the console. */
  providers: ConsoleSignInProvider[];
}

/**
 * The state an Action answers when the API refused it for want of a recent
 * re-authentication. `Reauthentication.Request` in the form reads it and asks
 * the operator, and the form is sent again once they have answered.
 */
export interface ReauthenticationRequiredState {
  ok: false;
  message: string;
  reauthentication: ReauthenticationFactors & { tenantId: string };
}

/**
 * Whether what {@link withReauthentication} answered is the request for a
 * re-authentication, which an Action returns as it is so the form can ask.
 */
export const isReauthenticationRequired = <T>(
  result: T | ReauthenticationRequiredState
): result is ReauthenticationRequiredState =>
  typeof result === "object" && result !== null && "reauthentication" in result;

/**
 * Let a refusal for want of a re-authentication through to
 * {@link withReauthentication}, which is the one place that answers it. A
 * `lib/` function whose RPC asks for a step-up calls this first in its `catch`,
 * beside `rethrowUnauthenticatedRpcError`.
 */
export const rethrowReauthenticationRequiredRpcError = (
  cause: unknown
): void => {
  if (rpcErrorHasReason(cause, RPC_ERROR_REASON.reauthenticationRequired)) {
    throw cause;
  }
};

/**
 * The second factors the account holds. A read that fails leaves the other
 * proofs on offer, so the operator is not stopped by it.
 */
const readSecondFactors = async (
  tenantId: string,
  sessionToken: string
): Promise<Pick<ReauthenticationFactors, "authenticator" | "passkey">> => {
  try {
    const [status, { passkeys }] = await Promise.all([
      apiClient.auth.getMfaStatus(
        { tenant: { tenantId } },
        withSessionHeaders(sessionToken)
      ),
      apiClient.auth.listPasskeys(
        { tenant: { tenantId } },
        withSessionHeaders(sessionToken)
      ),
    ]);

    return { authenticator: status.enabled, passkey: passkeys.length > 0 };
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return { authenticator: false, passkey: false };
  }
};

/**
 * The proofs the dialog offers. When the linked accounts cannot be read, the
 * password is offered: most operators have one, and an empty dialog would
 * leave no way on.
 */
const readReauthenticationFactors = async (
  tenantId: string,
  sessionToken: string
): Promise<ReauthenticationFactors> => {
  const [secondFactors, clients, identities] = await Promise.all([
    readSecondFactors(tenantId, sessionToken),
    getSignInClients(tenantId),
    getMyIdentities(tenantId),
  ]);

  return identities.ok
    ? {
        ...secondFactors,
        password: identities.hasPassword,
        providers: confirmingProviders(identities.identities, clients),
      }
    : { ...secondFactors, password: true, providers: [] };
};

/**
 * Run a Server Action's work, and answer a refusal for want of a
 * re-authentication with the state that asks the operator for one. Every other
 * outcome is `run`'s own. Wrap it inside `withAdminSessionReauth`, so a session
 * that is gone still signs the operator out first.
 */
export const withReauthentication = async <T>(
  tenantId: string,
  locale: Locale,
  run: () => Promise<T>
): Promise<T | ReauthenticationRequiredState> => {
  try {
    return await run();
  } catch (error) {
    if (!rpcErrorHasReason(error, RPC_ERROR_REASON.reauthenticationRequired)) {
      throw error;
    }

    const [t, sessionToken] = await Promise.all([
      getMessagesFor(locale),
      getAccessToken(),
    ]);

    return {
      message: t("admin.reauthentication.required"),
      ok: false,
      reauthentication: {
        ...(await readReauthenticationFactors(tenantId, sessionToken)),
        tenantId,
      },
    };
  }
};

export type ReauthenticateAdminInput =
  | { password: string }
  | { confirmation: AdminMfaConfirmation };

export type ReauthenticateAdminResult =
  | { ok: true }
  | { ok: false; message: string; fieldErrors?: { password?: string } };

/**
 * Send one proof to the API and keep the step-up token it earns, or answer
 * `false` when the API returned no usable one. A refusal is thrown.
 */
const earnStepUp = async (
  tenantId: string,
  proof: ReauthenticateAdminInput | { identity: ProviderIdToken },
  accessToken: string
): Promise<boolean> => {
  const response = await apiClient.auth.reauthenticate(
    {
      tenant: { tenantId },
      ...("identity" in proof
        ? { identity: toIdTokenMessage(proof.identity) }
        : proof),
    },
    withSessionHeaders(accessToken)
  );

  const token = response.stepUpToken?.token.trim() ?? "";
  const expiresAt = parseInstant(response.stepUpToken?.expiresAt ?? "");

  if (!(token && expiresAt)) {
    return false;
  }

  await writeStepUpCookie({ expiresAt, token });

  return true;
};

/**
 * Prove the operator again, with their password or one of their second
 * factors, and keep the step-up token it earns for the operations that ask
 * for one.
 *
 * **Server Actions only**, since it writes the cookie.
 */
export const reauthenticateAdmin = async (
  tenantId: string,
  input: ReauthenticateAdminInput,
  locale: Locale
): Promise<ReauthenticateAdminResult> => {
  const [t, sessionToken] = await Promise.all([
    getMessagesFor(locale),
    getAccessToken(),
  ]);

  if (!sessionToken) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    return (await earnStepUp(tenantId, input, sessionToken))
      ? { ok: true }
      : { message: t("admin.reauthentication.errors.failed"), ok: false };
  } catch (error) {
    // A refused code or passkey is `unauthenticated`, as a session that is
    // gone is, so the reason is read before anything signs the operator out.
    const rejected = await confirmationRejectionMessage(error, locale);

    if (rejected) {
      return { message: rejected, ok: false };
    }

    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    if (rpcErrorHasFieldViolation(error, "password")) {
      const invalid = t("admin.reauthentication.errors.invalid_password");

      return {
        fieldErrors: { password: invalid },
        message: invalid,
        ok: false,
      };
    }

    return {
      message: rpcErrorMessage(
        error,
        t("admin.reauthentication.errors.failed"),
        { locale }
      ),
      ok: false,
    };
  }
};

/**
 * Prove the operator again with a fresh sign-in to a provider account that
 * signs them in to the console. `accessToken` is their session, which the
 * provider's answer does not carry.
 *
 * **Route Handlers only**, since it writes the cookie for the answer to a
 * sign-in that left the console.
 */
export const reauthenticateWithProvider = async (
  tenantId: string,
  identity: ProviderIdToken,
  accessToken: string
): Promise<ReauthenticationOutcome> => {
  try {
    return (await earnStepUp(tenantId, { identity }, accessToken))
      ? "confirmed"
      : "failed";
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return hasIdTokenViolation(error, "identity") ? "unconfirmed" : "failed";
  }
};
