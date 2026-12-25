import { IdentityProvider } from "@publira/api-client/admin/auth";
import { Code, isRpcError } from "@publira/api-client/errors";
import { dropFailedCacheEntry } from "@publira/utils/cached-read";
import { cacheTag } from "next/cache";

import { apiClient } from "./api-client";
import type { ConsoleSignInProvider } from "./sign-in-provider";

/** The client the console signs in with at one provider, as the authorization request names it. */
export interface SignInClient {
  clientId: string;
  /**
   * The Microsoft directory whose accounts sign in. Empty for Google, and for
   * the Microsoft client readers sign in with, which takes any directory's.
   */
  directoryId: string;
  provider: ConsoleSignInProvider;
}

/** `null` for a provider this build has no button for. */
export const toSignInProvider = (
  provider: IdentityProvider
): ConsoleSignInProvider | null => {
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
  provider: ConsoleSignInProvider
): IdentityProvider =>
  provider === "google" ? IdentityProvider.GOOGLE : IdentityProvider.MICROSOFT;

/** The ID token a provider answered a sign-in with, and the nonce it was asked with. */
export interface ProviderIdToken {
  idToken: string;
  nonce: string;
  provider: ConsoleSignInProvider;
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

/**
 * The tag the offered providers are filed under. A save of the console-only
 * clients clears it, and so does one of the site's, which the console signs in
 * with where it has none of its own.
 */
export const consoleSignInProvidersCacheTag = (tenantId: string): string =>
  `tenant:${tenantId.trim()}:console-sign-in-providers`;

/**
 * The providers operators of `tenantId` can sign in to its console with: those
 * the tenant has a client for.
 *
 * A failed read offers none rather than failing the screen, because every
 * screen that shows a provider has another way through beside it. The release
 * before this one's server does not have the RPC at all.
 */
export const getSignInClients = async (
  tenantId: string
): Promise<SignInClient[]> => {
  "use cache";
  cacheTag(consoleSignInProvidersCacheTag(tenantId));

  try {
    const response = await apiClient.auth.listSignInProviders({
      tenant: { tenantId },
    });

    return response.providers.flatMap(({ clientId, directoryId, provider }) => {
      const name = toSignInProvider(provider);

      return name && clientId
        ? [{ clientId, directoryId, provider: name }]
        : [];
    });
  } catch (error) {
    dropFailedCacheEntry();

    if (!isRpcError(error, Code.Unimplemented)) {
      console.warn("[web-admin] getSignInClients failed", error);
    }

    return [];
  }
};
