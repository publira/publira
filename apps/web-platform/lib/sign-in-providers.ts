import { Code, isRpcError } from "@publira/api-client/errors";
import { IdentityProvider } from "@publira/api-client/platform/auth";
import { dropFailedCacheEntry } from "@publira/utils/cached-read";
import { cacheLife, cacheTag } from "next/cache";

import { apiClient, SHARED_READ_CACHE_LIFE } from "./api-client";
import type { SignInProvider } from "./sign-in-provider";

/** The platform's client of one provider, as the authorization request names it. */
export interface SignInClient {
  clientId: string;
  /** The Microsoft directory whose accounts sign in; empty for Google. */
  directoryId: string;
  provider: SignInProvider;
}

/** `null` for a provider this build has no button for. */
export const toSignInProvider = (
  provider: IdentityProvider
): SignInProvider | null => {
  switch (provider) {
    case IdentityProvider.GOOGLE: {
      return "google";
    }

    case IdentityProvider.MICROSOFT: {
      return "microsoft";
    }

    default: {
      return null;
    }
  }
};

export const fromSignInProvider = (
  provider: SignInProvider
): IdentityProvider =>
  provider === "google" ? IdentityProvider.GOOGLE : IdentityProvider.MICROSOFT;

/** The ID token a provider answered a sign-in with, and the nonce it was asked with. */
export interface ProviderIdToken {
  idToken: string;
  nonce: string;
  provider: SignInProvider;
}

/** {@link ProviderIdToken} as the API takes it. */
export const toIdTokenMessage = ({
  idToken,
  nonce,
  provider,
}: ProviderIdToken) => ({
  idToken,
  nonce,
  provider: fromSignInProvider(provider),
});

/** The tag the offered providers are filed under, and a save of the clients clears. */
export const platformSignInProvidersCacheTag = "platform:sign-in-providers";

/**
 * The providers operators can sign in with: those the platform has a client
 * for.
 *
 * A failed read offers none rather than failing the screen, because every
 * screen that shows a provider has another way through beside it. The release
 * before this one's server does not have the RPC at all.
 */
export const getSignInClients = async (): Promise<SignInClient[]> => {
  "use cache";
  cacheLife(SHARED_READ_CACHE_LIFE);
  cacheTag(platformSignInProvidersCacheTag);

  try {
    const response = await apiClient.auth.listSignInProviders({});

    return response.providers.flatMap(({ clientId, directoryId, provider }) => {
      const name = toSignInProvider(provider);

      return name && clientId
        ? [{ clientId, directoryId, provider: name }]
        : [];
    });
  } catch (error) {
    dropFailedCacheEntry();

    if (!isRpcError(error, Code.Unimplemented)) {
      console.warn("[web-platform] getSignInClients failed", error);
    }

    return [];
  }
};
