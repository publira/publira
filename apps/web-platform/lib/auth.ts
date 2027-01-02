import {
  isExpectedNullableRpcError,
  isRejectedRequestRpcError,
  isUnauthenticatedRpcError,
  RPC_ERROR_REASON,
  rpcErrorDisposition,
  rpcErrorHasReason,
} from "@publira/api-client/errors";
import type { CachedRead } from "@publira/utils/cached-read";
import { dropFailedCacheEntry } from "@publira/utils/cached-read";
import { toLoginDevice } from "@publira/web-session";
import type { LoginDevice } from "@publira/web-session";
import { cacheLife, cacheTag } from "next/cache";

import {
  apiClient,
  buildClientAddressHeaders,
  buildSessionHeaders,
} from "./api-client";
import { PLATFORM_SESSION_CACHE_TAG } from "./auth-shared";
import { toIssuedMfaChallenge } from "./mfa-challenge";
import type { IssuedMfaChallenge } from "./mfa-challenge";
import { normalizePlatformRole } from "./roles";
import { resolveAccessToken } from "./session";
import { toPlatformSession } from "./session-cookie";
import type { PlatformSession } from "./session-cookie";

export {
  PLATFORM_SESSION_COOKIE_NAME,
  sanitizeRedirectPath,
} from "./auth-shared";

export interface PlatformCurrentOperator {
  name: string;
  publicId: string;
  role: string;
}

/**
 * The signed-in operator, or why they could not be read.
 *
 * `requiresSignIn` separates a session the API rejected from a `GetMe` that
 * answered nothing useful. Only the first is a reason to send the operator
 * through login again.
 */
export type GetPlatformCurrentOperatorResult =
  | { ok: true; operator: PlatformCurrentOperator }
  | { ok: false; requiresSignIn: boolean };

/**
 * What a password sign-in came to. A refused one says whether the credentials
 * were wrong, or why the password was not checked at all — too many attempts,
 * or a password sign-in that is turned off — which is no reason to tell the
 * operator their password is wrong.
 *
 * A right password that still owes a second factor earns a challenge rather
 * than a session, and `processing` is a response the console cannot hold: the
 * password was right, so it is no reason to say the credentials were not.
 *
 * A session and a challenge both carry the login device the right password was
 * issued, for the next password sign-in from this browser to present, or
 * `null` from a server that issues none.
 */
export type PlatformLoginResult =
  | {
      ok: true;
      kind: "session";
      device: LoginDevice | null;
      session: PlatformSession;
    }
  | (IssuedMfaChallenge & {
      ok: true;
      kind: "challenge";
      device: LoginDevice | null;
    })
  | {
      ok: false;
      refusal: "credentials" | "password-off" | "processing" | "rate-limited";
    };

/**
 * Sign in with a password. `deviceToken` is the login device token this
 * browser holds, empty when it holds none.
 */
export const loginPlatform = async (
  email: string,
  password: string,
  deviceToken: string
): Promise<PlatformLoginResult> => {
  try {
    const response = await apiClient.auth.login(
      {
        deviceToken,
        email,
        password,
      },
      await buildClientAddressHeaders()
    );

    const device = toLoginDevice(response.device);

    if (response.mfaChallenge) {
      const challenge = toIssuedMfaChallenge(response.mfaChallenge);

      return challenge
        ? { ...challenge, device, kind: "challenge", ok: true }
        : { ok: false, refusal: "processing" };
    }

    const session = toPlatformSession(
      response.accessToken?.token,
      response.accessToken?.expiresAt
    );

    if (!session) {
      return { ok: false, refusal: "credentials" };
    }

    return { kind: "session", ok: true, device, session };
  } catch (error) {
    if (rpcErrorHasReason(error, RPC_ERROR_REASON.passwordSignInDisabled)) {
      return { ok: false, refusal: "password-off" };
    }

    if (isRejectedRequestRpcError(error)) {
      return {
        ok: false,
        refusal:
          rpcErrorDisposition(error) === "rate-limited"
            ? "rate-limited"
            : "credentials",
      };
    }

    throw error;
  }
};

export const logoutPlatform = async (accessToken: string): Promise<void> => {
  if (!accessToken.trim()) {
    return;
  }

  try {
    await apiClient.auth.logout({}, buildSessionHeaders(accessToken));
  } catch {
    // The cookie is cleared either way: an expired session and an unreachable
    // API both leave the caller with nothing worth keeping.
  }
};

/**
 * `GetMe` for one session.
 *
 * Every console route awaits it — the chrome names the operator, and
 * `verifyPlatformSession` gates each shared read on it — so its `stale` is how
 * long a browser keeps a route before asking again whether the session still
 * stands. Five minutes is the shortest that still lets the routes keep their
 * prefetched App Shell.
 */
const getPlatformCurrentOperatorForSession = async (
  sid: string
): Promise<CachedRead<GetPlatformCurrentOperatorResult>> => {
  "use cache: private";
  cacheLife({ stale: 300 });
  cacheTag(PLATFORM_SESSION_CACHE_TAG);

  if (!sid) {
    dropFailedCacheEntry();

    return { ok: false, requiresSignIn: true };
  }

  try {
    const response = await apiClient.auth.getMe({}, buildSessionHeaders(sid));
    const { user } = response;

    if (!user) {
      dropFailedCacheEntry();

      return { ok: false, requiresSignIn: false };
    }

    return {
      ok: true,
      operator: {
        name: user.name,
        publicId: user.publicId,
        role: normalizePlatformRole(user.role),
      },
    };
  } catch (error) {
    if (isUnauthenticatedRpcError(error)) {
      // A rejected session must not be cached, or the console would keep
      // redirecting to /login after the operator has signed in again.
      dropFailedCacheEntry();

      return { ok: false, requiresSignIn: true };
    }

    if (isExpectedNullableRpcError(error)) {
      // `GetMe` refuses an account that holds no platform role. Not kept, so
      // an operator whose role is given back is let in on the next request.
      dropFailedCacheEntry();

      return { ok: false, requiresSignIn: false };
    }

    // Anything else — an unreachable API included — is the console's error
    // screen, thrown by the caller. Only the verdict crosses the cache
    // boundary, so the cause is logged here, where the error is still whole.
    console.warn("[web-platform] getPlatformCurrentOperator failed", error);
    dropFailedCacheEntry();

    return { ok: false, requiresSignIn: false, unexpected: true };
  }
};

/**
 * The signed-in operator, or why there is none. A failure that is neither a
 * rejected session nor an operator the API does not show reaches the error
 * boundary.
 */
export const getPlatformCurrentOperator =
  async (): Promise<GetPlatformCurrentOperatorResult> => {
    const { unexpected, ...result } =
      await getPlatformCurrentOperatorForSession(await resolveAccessToken());

    if (unexpected) {
      throw new Error("The signed-in operator could not be read.");
    }

    return result;
  };
