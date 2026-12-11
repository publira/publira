/**
 * The console's side of a re-authentication: the operations a session alone
 * does not reach — handing out a platform or tenant console role, the install's
 * mail, storage, and search credentials, its policy and retention defaults,
 * and deleting a tenant, a reader, or an operator — are refused with
 * `REAUTHENTICATION_REQUIRED` until the operator proves again who they are.
 * The proof earns a step-up token, kept in its own cookie and sent beside the
 * session by `stepUpCallOptions`, and the form that was refused is sent again.
 *
 * The console asks before it calls when it holds no token, rather than waiting
 * for the API to refuse: a server of the release before this console's takes
 * a session alone, and the console still asks for the proof against it.
 */

import { rpcErrorMessage } from "@publira/api-client/error-messages";
import {
  rethrowUnclassifiedRpcError,
  RPC_ERROR_REASON,
  rpcErrorHasFieldViolation,
  rpcErrorHasReason,
} from "@publira/api-client/errors";
import type { Locale } from "@publira/i18n";
import { parseInstant } from "@publira/utils";

import {
  apiClient,
  buildSessionHeaders,
  resolveAccessToken,
} from "./api-client";
import { getPlatformCurrentOperator } from "./auth";
import { rethrowUnauthenticatedRpcError } from "./auth-shared";
import { getMessagesFor } from "./messages";
import { normalizePlatformRole } from "./roles";
import { hasStepUpToken, writeStepUpCookie } from "./step-up";

/**
 * The state an Action answers when the API refused it for want of a recent
 * re-authentication. `Reauthentication.Request` in the form reads it and asks
 * the operator, and the form is sent again once they have answered.
 * `authenticator` says whether the dialog offers a code beside the password,
 * which every operator has.
 */
export interface ReauthenticationRequiredState {
  ok: false;
  message: string;
  reauthentication: { authenticator: boolean };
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
 * Whether the operator holds an authenticator, for the dialog to offer a code
 * beside the password. A read that fails leaves the password alone on offer,
 * which every operator can answer with, so the operator is not stopped by it.
 */
const holdsAuthenticator = async (accessToken: string): Promise<boolean> => {
  try {
    const status = await apiClient.auth.getMfaStatus(
      {},
      buildSessionHeaders(accessToken)
    );

    return status.enabled;
  } catch (error) {
    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    return false;
  }
};

/**
 * The least role an operation asking for a re-authentication admits, as the
 * platform API's `stepUpProcedures` gives it. A weaker role is not asked for a
 * proof that would not admit it, and reaches the API's own refusal instead.
 */
export type StepUpLeastRole = "platform_operator" | "platform_super_admin";

const reachesRole = (role: string, least: StepUpLeastRole): boolean => {
  const normalized = normalizePlatformRole(role);

  return least === "platform_operator"
    ? normalized === "platform_operator" ||
        normalized === "platform_super_admin"
    : normalized === "platform_super_admin";
};

/**
 * Whether the signed-in operator would be asked for a proof before `run`: they
 * hold no step-up token, and their role reaches `least`. An operator that
 * cannot be read is left to `run`, whose refusal says why.
 */
const asksBeforeCalling = async (least: StepUpLeastRole): Promise<boolean> => {
  if (await hasStepUpToken()) {
    return false;
  }

  const current = await getPlatformCurrentOperator();

  return current.ok && reachesRole(current.operator.role, least);
};

const reauthenticationRequired = async (
  locale: Locale
): Promise<ReauthenticationRequiredState> => {
  const [t, accessToken] = await Promise.all([
    getMessagesFor(locale),
    resolveAccessToken(),
  ]);

  return {
    message: t("platform.reauthentication.required"),
    ok: false,
    reauthentication: {
      authenticator: await holdsAuthenticator(accessToken),
    },
  };
};

/**
 * Run a Server Action's work, an operation that asks for a re-authentication
 * of an operator whose role reaches `least`, and answer for want of one with
 * the state that asks the operator for it: before `run` when this browser holds
 * no step-up token, and after it when the API refused the token it holds.
 * Every other outcome is `run`'s own. Wrap it inside
 * `withPlatformSessionReauth`, so a session that is gone still signs the
 * operator out first.
 */
export const withReauthentication = async <T>(
  locale: Locale,
  least: StepUpLeastRole,
  run: () => Promise<T>
): Promise<T | ReauthenticationRequiredState> => {
  if (await asksBeforeCalling(least)) {
    return reauthenticationRequired(locale);
  }

  try {
    return await run();
  } catch (error) {
    if (!rpcErrorHasReason(error, RPC_ERROR_REASON.reauthenticationRequired)) {
      throw error;
    }

    return reauthenticationRequired(locale);
  }
};

export type ReauthenticatePlatformInput =
  | { password: string }
  | { code: string };

export type ReauthenticatePlatformResult =
  | { ok: true }
  | { ok: false; message: string; fieldErrors?: { password?: string } };

/**
 * Prove the operator again, with their password or a code from their
 * authenticator, and keep the step-up token it earns for the operations that
 * ask for one.
 *
 * **Server Actions only**, since it writes the cookie.
 */
export const reauthenticatePlatform = async (
  input: ReauthenticatePlatformInput,
  locale: Locale
): Promise<ReauthenticatePlatformResult> => {
  const [t, accessToken] = await Promise.all([
    getMessagesFor(locale),
    resolveAccessToken(),
  ]);

  if (!accessToken) {
    return { message: t("errors.rpc.unauthenticated"), ok: false };
  }

  try {
    const response = await apiClient.auth.reauthenticate(
      {
        code: "code" in input ? input.code : "",
        password: "password" in input ? input.password : "",
      },
      buildSessionHeaders(accessToken)
    );

    const token = response.stepUpToken?.token.trim() ?? "";
    const expiresAt = parseInstant(response.stepUpToken?.expiresAt ?? "");

    if (!(token && expiresAt)) {
      return {
        message: t("platform.reauthentication.errors.failed"),
        ok: false,
      };
    }

    await writeStepUpCookie({ expiresAt, token });

    return { ok: true };
  } catch (error) {
    // A refused code is `unauthenticated`, as a session that is gone is, so
    // the reason is read before anything signs the operator out.
    if (rpcErrorHasReason(error, RPC_ERROR_REASON.mfaLocked)) {
      return { message: t("platform.auth.mfa.errors.locked"), ok: false };
    }

    if (rpcErrorHasReason(error, RPC_ERROR_REASON.mfaInvalidCode)) {
      return { message: t("platform.auth.mfa.errors.invalid_code"), ok: false };
    }

    rethrowUnauthenticatedRpcError(error);
    rethrowUnclassifiedRpcError(error);

    if (rpcErrorHasFieldViolation(error, "password")) {
      const invalid = t("platform.reauthentication.errors.invalid_password");

      return {
        fieldErrors: { password: invalid },
        message: invalid,
        ok: false,
      };
    }

    return {
      message: rpcErrorMessage(
        error,
        t("platform.reauthentication.errors.failed"),
        { locale }
      ),
      ok: false,
    };
  }
};
