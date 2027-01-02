/**
 * The Google and Microsoft accounts operators sign in with: signing in with
 * one, setting a new account up with one, and linking and unlinking them.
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
  buildClientAddressHeaders,
  buildSessionHeaders,
} from "./api-client";
import { OUTSIDE_CHANGE_CACHE_LIFE } from "./cached-read";
import { toIssuedMfaChallenge } from "./mfa-challenge";
import type { IssuedMfaChallenge } from "./mfa-challenge";
import type { OperatorProof } from "./operator-proof";
import { resolveAccessToken } from "./session";
import { toPlatformSession } from "./session-cookie";
import type { PlatformSession } from "./session-cookie";
import type { SignInProvider } from "./sign-in-provider";
import {
  fromSignInProvider,
  toIdTokenMessage,
  toSignInProvider,
} from "./sign-in-providers";
import type { ProviderIdToken } from "./sign-in-providers";

/**
 * Why a sign-in to a provider did not do what it was for, as the screens name
 * it. Each one is a notice code a redirect can carry.
 */
export type ProviderSignInRefusal =
  /** The ID token did not verify, or its nonce was spent already. */
  | "failed"
  | "rate_limited"
  /** The platform has no client for the provider, or the provider did not answer. */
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
  | { ok: true; kind: "session"; session: PlatformSession }
  | { ok: true; kind: "challenge"; challenge: IssuedMfaChallenge }
  | { ok: false; refusal: ProviderSignInRefusal | "not_linked" };

/**
 * Sign in as the operator the provider account is linked to. One who owes a
 * second factor earns a challenge, as a password does.
 */
export const loginWithProvider = async (
  identity: ProviderIdToken
): Promise<LoginWithProviderResult> => {
  try {
    const response = await apiClient.auth.loginWithIdToken(
      { acceptsMfaChallenge: true, identity: toIdTokenMessage(identity) },
      await buildClientAddressHeaders()
    );

    if (response.mfaChallenge) {
      const challenge = toIssuedMfaChallenge(response.mfaChallenge);

      return challenge
        ? { challenge, kind: "challenge", ok: true }
        : { ok: false, refusal: "failed" };
    }

    const session = toPlatformSession(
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

export type SetUpSignInResult =
  | { ok: true }
  | {
      ok: false;
      refusal: ProviderSignInRefusal | "invalid_link" | "linked_elsewhere";
    };

/**
 * Give a new operator's account the provider account as its way to sign in,
 * spending the link they were mailed. It starts no session.
 */
export const setUpSignInWithProvider = async (
  token: string,
  identity: ProviderIdToken
): Promise<SetUpSignInResult> => {
  try {
    await apiClient.auth.setUpSignInWithIdToken(
      { identity: toIdTokenMessage(identity), token },
      await buildClientAddressHeaders()
    );

    return { ok: true };
  } catch (error) {
    rethrowUnclassifiedRpcError(error);

    if (
      rpcErrorHasReason(error, RPC_ERROR_REASON.identityLinkedToAnotherAccount)
    ) {
      return { ok: false, refusal: "linked_elsewhere" };
    }

    // The link was mistyped or withdrawn. One that has expired or was used is
    // a precondition, as a provider without a client is, and the screen the
    // operator returns to checks the link again and says which.
    if (isRpcError(error, Code.NotFound)) {
      return { ok: false, refusal: "invalid_link" };
    }

    return { ok: false, refusal: providerSignInRefusal(error) };
  }
};

export interface LinkedIdentity {
  /** The address the account had when it was linked. */
  email: string;
  /** RFC 3339, empty when the API answered none. */
  linkedAt: string;
  provider: SignInProvider;
}

export type GetMyIdentitiesResult =
  | { hasPassword: boolean; identities: LinkedIdentity[]; ok: true }
  | { ok: false; requiresSignIn: boolean };

/**
 * The tag the operator's own linked accounts are filed under, and linking or
 * unlinking one clears.
 */
export const PLATFORM_IDENTITIES_CACHE_TAG = "platform-identities";

const getMyIdentitiesForSession = async (
  accessToken: string
): Promise<CachedRead<GetMyIdentitiesResult>> => {
  "use cache: private";
  cacheTag(PLATFORM_IDENTITIES_CACHE_TAG);
  cacheLife(OUTSIDE_CHANGE_CACHE_LIFE);

  if (!accessToken) {
    dropFailedCacheEntry();

    return { ok: false, requiresSignIn: true };
  }

  try {
    const response = await apiClient.auth.listMyIdentities(
      {},
      buildSessionHeaders(accessToken)
    );

    return {
      hasPassword: response.hasPassword,
      identities: response.identities.flatMap((identity) => {
        const provider = toSignInProvider(identity.provider);

        return provider
          ? [
              {
                email: identity.email,
                linkedAt: parseInstant(identity.linkedAt)
                  ? identity.linkedAt
                  : "",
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

    console.warn("[web-platform] getMyIdentities failed", error);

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
export const getMyIdentities = async (): Promise<GetMyIdentitiesResult> => {
  const { unexpected, ...result } = await getMyIdentitiesForSession(
    await resolveAccessToken()
  );

  if (unexpected) {
    throw new Error("The linked accounts could not be read.");
  }

  return result;
};

/** The one proof a link or an unlink is sent with. */
const toProofMessage = (proof: OperatorProof) => {
  if ("identity" in proof) {
    return { confirmation: toIdTokenMessage(proof.identity) };
  }

  return proof;
};

/**
 * Link the provider account `identity` proves to the operator `accessToken`
 * signed in, or throw the API's refusal for `linkRefusal` to read.
 */
export const linkIdentity = async (
  identity: ProviderIdToken,
  proof: OperatorProof,
  accessToken?: string
): Promise<void> => {
  await apiClient.auth.linkIdentity(
    { identity: toIdTokenMessage(identity), ...toProofMessage(proof) },
    buildSessionHeaders(await resolveAccessToken(accessToken))
  );
};

/** Unlink the operator's account of `provider`, or throw the API's refusal. */
export const unlinkIdentity = async (
  provider: SignInProvider,
  proof: OperatorProof,
  accessToken?: string
): Promise<void> => {
  await apiClient.auth.unlinkIdentity(
    { provider: fromSignInProvider(provider), ...toProofMessage(proof) },
    buildSessionHeaders(await resolveAccessToken(accessToken))
  );
};

/** Whether the API refused the ID token it was sent as `field`. */
export const hasIdTokenViolation = (
  cause: unknown,
  field: "confirmation" | "identity"
): boolean =>
  ["id_token", "nonce", "provider"].some((name) =>
    rpcErrorHasFieldViolation(cause, `${field}.${name}`)
  );

/** What became of a link or an unlink, as the account screen names it. */
export type IdentityChangeRefusal =
  | "already_linked"
  | "failed"
  /** Unlinking it would leave the operator without a way to sign in. */
  | "last_method"
  | "linked_elsewhere"
  | "rate_limited"
  | "unavailable"
  /** The sign-in given as proof was not to an account linked to the operator. */
  | "unconfirmed"
  /** The sign-in to the account being linked did not verify. */
  | "unverified";

/**
 * Why the API refused to link or unlink a provider account, once a refused
 * password, code, or passkey has been ruled out with `proofRefusal`. A session that is
 * gone and a failure no copy describes are rethrown.
 */
export const identityChangeRefusal = (
  cause: unknown,
  change: "link" | "unlink"
): IdentityChangeRefusal => {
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

  if (hasIdTokenViolation(cause, "confirmation")) {
    return "unconfirmed";
  }

  if (hasIdTokenViolation(cause, "identity")) {
    return "unverified";
  }

  switch (rpcErrorDisposition(cause)) {
    case "precondition": {
      return change === "unlink" ? "last_method" : "unavailable";
    }

    case "rate-limited": {
      return "rate_limited";
    }

    case "unavailable": {
      return "unavailable";
    }

    default: {
      return "failed";
    }
  }
};
