/**
 * The Google and Microsoft accounts operators sign in to the console with:
 * signing in with one, accepting an invitation with one, and linking them.
 */

import {
  Code,
  isRpcError,
  isUnauthenticatedRpcError,
  rethrowUnauthenticatedRpcError,
  rethrowUnclassifiedRpcError,
  RPC_ERROR_REASON,
  rpcErrorDisposition,
  rpcErrorHasFieldViolation,
  rpcErrorHasReason,
} from "@publira/api-client/errors";
import { parseInstant } from "@publira/utils";
import type { CachedRead } from "@publira/utils/cached-read";
import { dropFailedCacheEntry } from "@publira/utils/cached-read";
import { cacheLife, cacheTag } from "next/cache";

import {
  apiClient,
  withClientAddressHeaders,
  withSessionHeaders,
} from "./api-client";
import { tenantCacheTag } from "./cache-tag";
import { OUTSIDE_CHANGE_CACHE_LIFE } from "./cached-read";
import type { AdminMfaConfirmation } from "./mfa";
import { toIssuedMfaChallenge } from "./mfa-challenge";
import type { IssuedMfaChallenge } from "./mfa-challenge";
import { getAccessToken } from "./session";
import { toAdminSession } from "./session-cookie";
import type { AdminSession } from "./session-cookie";
import type { ConsoleSignInProvider } from "./sign-in-provider";
import { toIdTokenMessage, toSignInProvider } from "./sign-in-providers";
import type { ProviderIdToken } from "./sign-in-providers";

/**
 * Why a sign-in to a provider did not do what it was for, as the screens name
 * it. Each one is a notice code a redirect can carry.
 */
export type ProviderSignInRefusal =
  /** The ID token did not verify, or its nonce was spent already. */
  | "failed"
  | "rate_limited"
  /** The tenant has no client for the provider, or the provider did not answer. */
  | "unavailable";

/**
 * What the API refused a sessionless call's ID token for. `unauthenticated` is
 * the token here: there is no session it could be about.
 */
const providerSignInRefusal = (cause: unknown): ProviderSignInRefusal => {
  switch (rpcErrorDisposition(cause)) {
    case "precondition":
    case "unavailable": {
      return "unavailable";
    }

    case "rate-limited": {
      return "rate_limited";
    }

    default: {
      return "failed";
    }
  }
};

export type LoginWithProviderResult =
  | { ok: true; kind: "session"; session: AdminSession }
  | { ok: true; kind: "challenge"; challenge: IssuedMfaChallenge }
  | { ok: false; refusal: ProviderSignInRefusal | "not_linked" };

/**
 * Sign in as the operator the provider account is linked to. One who owes a
 * second factor earns a challenge, as a password does.
 */
export const loginWithProvider = async (
  tenantId: string,
  identity: ProviderIdToken
): Promise<LoginWithProviderResult> => {
  try {
    const response = await apiClient.auth.loginWithIdToken(
      {
        acceptsMfaChallenge: true,
        identity: toIdTokenMessage(identity),
        tenant: { tenantId },
      },
      await withClientAddressHeaders()
    );

    if (response.mfaChallenge) {
      const challenge = toIssuedMfaChallenge(response.mfaChallenge);

      return challenge
        ? { challenge, kind: "challenge", ok: true }
        : { ok: false, refusal: "failed" };
    }

    const session = toAdminSession(
      response.accessToken?.token,
      response.accessToken?.expiresAt
    );

    return session
      ? { kind: "session", ok: true, session }
      : { ok: false, refusal: "failed" };
  } catch (error) {
    rethrowUnclassifiedRpcError(error);

    if (rpcErrorHasReason(error, RPC_ERROR_REASON.identityNotLinked)) {
      return { ok: false, refusal: "not_linked" };
    }

    return { ok: false, refusal: providerSignInRefusal(error) };
  }
};

export type AcceptInvitationWithProviderResult =
  | { ok: true }
  | {
      ok: false;
      refusal:
        | ProviderSignInRefusal
        | "already_linked"
        | "link_after_sign_in"
        | "linked_elsewhere";
    };

/**
 * Accept the invitation `token` is of, linking the provider account to the
 * account it lands on in place of a password. It starts no session.
 */
export const acceptInvitationWithProvider = async (
  tenantId: string,
  token: string,
  identity: ProviderIdToken
): Promise<AcceptInvitationWithProviderResult> => {
  try {
    await apiClient.auth.acceptTenantAdminInvitation(
      { identity: toIdTokenMessage(identity), tenant: { tenantId }, token },
      await withClientAddressHeaders()
    );

    return { ok: true };
  } catch (error) {
    rethrowUnclassifiedRpcError(error);

    if (
      rpcErrorHasReason(error, RPC_ERROR_REASON.identityLinkedToAnotherAccount)
    ) {
      return { ok: false, refusal: "linked_elsewhere" };
    }

    if (rpcErrorHasReason(error, RPC_ERROR_REASON.providerAlreadyLinked)) {
      return { ok: false, refusal: "already_linked" };
    }

    if (rpcErrorHasReason(error, RPC_ERROR_REASON.linkIdentityAfterSignIn)) {
      return { ok: false, refusal: "link_after_sign_in" };
    }

    // An invitation that has expired or was cancelled is a precondition, as a
    // provider without a client is. The screen the operator returns to reads
    // the invitation again and says so.
    return { ok: false, refusal: providerSignInRefusal(error) };
  }
};

export interface LinkedIdentity {
  /**
   * RFC 3339, from when the account signs in to the console. Empty for one
   * linked on the site alone, which does not.
   */
  consoleLinkedAt: string;
  /** The address the account had when it was linked, empty when it had none. */
  email: string;
  provider: ConsoleSignInProvider;
}

export type GetMyIdentitiesResult =
  | { hasPassword: boolean; identities: LinkedIdentity[]; ok: true }
  | { ok: false; requiresSignIn: boolean };

/** The tag the operator's own linked accounts are filed under. */
export const adminIdentitiesCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "admin-identities");

const getMyIdentitiesForSession = async (
  tenantId: string,
  accessToken: string
): Promise<CachedRead<GetMyIdentitiesResult>> => {
  "use cache: private";
  cacheTag(adminIdentitiesCacheTag(tenantId));
  cacheLife(OUTSIDE_CHANGE_CACHE_LIFE);

  if (!accessToken) {
    dropFailedCacheEntry();

    return { ok: false, requiresSignIn: true };
  }

  try {
    const response = await apiClient.auth.listMyIdentities(
      { tenant: { tenantId } },
      withSessionHeaders(accessToken)
    );

    return {
      hasPassword: response.hasPassword,
      identities: response.identities.flatMap((identity) => {
        const provider = toSignInProvider(identity.provider);

        return provider
          ? [
              {
                consoleLinkedAt: parseInstant(identity.consoleLinkedAt)
                  ? identity.consoleLinkedAt
                  : "",
                email: identity.email,
                provider,
              },
            ]
          : [];
      }),
      ok: true,
    };
  } catch (error) {
    // The release before this one's server links no accounts, and every
    // operator it knows has a password.
    if (isRpcError(error, Code.Unimplemented)) {
      return { hasPassword: true, identities: [], ok: true };
    }

    dropFailedCacheEntry();

    if (isUnauthenticatedRpcError(error)) {
      return { ok: false, requiresSignIn: true };
    }

    console.warn("[web-admin] getMyIdentities failed", error);

    return {
      ok: false,
      requiresSignIn: false,
      unexpected: rpcErrorDisposition(error) === "unexpected",
    };
  }
};

/**
 * The provider accounts linked to the signed-in operator, and whether they
 * have a password beside them.
 */
export const getMyIdentities = async (
  tenantId: string
): Promise<GetMyIdentitiesResult> => {
  const { unexpected, ...result } = await getMyIdentitiesForSession(
    tenantId,
    await getAccessToken()
  );

  if (unexpected) {
    throw new Error("The linked accounts could not be read.");
  }

  return result;
};

/**
 * What a link is sent with beside the account: what signing in again would
 * take, which is the password with a second factor where the operator holds
 * one, or a sign-in to an account that signs in to the console already.
 */
export type LinkProof =
  | { confirmation: AdminMfaConfirmation; password: string }
  | { identity: ProviderIdToken };

/**
 * Link the provider account `identity` proves to the operator `accessToken`
 * signed in, for the console, or throw the API's refusal for `linkRefusal` to
 * read.
 */
export const linkIdentity = async (
  tenantId: string,
  identity: ProviderIdToken,
  proof: LinkProof,
  accessToken: string
): Promise<void> => {
  await apiClient.auth.linkIdentity(
    {
      identity: toIdTokenMessage(identity),
      tenant: { tenantId },
      ...("identity" in proof
        ? { linkedIdentity: toIdTokenMessage(proof.identity) }
        : proof),
    },
    withSessionHeaders(accessToken)
  );
};

/**
 * The providers of `identities` the operator can prove themselves with by
 * signing in again: those that sign in to the console, and that it still has a
 * client for.
 */
export const confirmingProviders = (
  identities: readonly LinkedIdentity[],
  clients: readonly { provider: ConsoleSignInProvider }[]
): ConsoleSignInProvider[] => {
  const offered = new Set(clients.map(({ provider }) => provider));

  return identities.flatMap(({ consoleLinkedAt, provider }) =>
    consoleLinkedAt && offered.has(provider) ? [provider] : []
  );
};

/** Whether the API refused the ID token it was sent as `field`. */
export const hasIdTokenViolation = (
  cause: unknown,
  field: "identity" | "linked_identity"
): boolean =>
  ["id_token", "nonce", "provider"].some((name) =>
    rpcErrorHasFieldViolation(cause, `${field}.${name}`)
  );

/** Why an account was not linked, as the account screen names it. */
export type IdentityLinkRefusal =
  | "already_linked"
  | "failed"
  | "linked_elsewhere"
  | "rate_limited"
  | "unavailable"
  /** The sign-in given as proof was not to an account the operator signs in with. */
  | "unconfirmed"
  /** The sign-in to the account being linked did not verify. */
  | "unverified";

/**
 * Why the API refused to link a provider account, once a refused password or
 * second factor has been ruled out. A session that is gone and a failure no
 * copy describes are rethrown.
 */
export const linkRefusal = (cause: unknown): IdentityLinkRefusal => {
  rethrowUnauthenticatedRpcError(cause);
  rethrowUnclassifiedRpcError(cause);

  if (rpcErrorHasReason(cause, RPC_ERROR_REASON.providerAlreadyLinked)) {
    return "already_linked";
  }

  if (
    rpcErrorHasReason(cause, RPC_ERROR_REASON.identityLinkedToAnotherAccount)
  ) {
    return "linked_elsewhere";
  }

  if (hasIdTokenViolation(cause, "linked_identity")) {
    return "unconfirmed";
  }

  if (hasIdTokenViolation(cause, "identity")) {
    return "unverified";
  }

  switch (rpcErrorDisposition(cause)) {
    case "rate-limited": {
      return "rate_limited";
    }

    case "precondition":
    case "unavailable": {
      return "unavailable";
    }

    default: {
      return "failed";
    }
  }
};
