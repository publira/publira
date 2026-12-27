import { IdentityProvider } from "@publira/api-client/admin/auth";
import { Code, isRpcError } from "@publira/api-client/errors";
import { dropFailedCacheEntry } from "@publira/utils/cached-read";
import { findEnumValue } from "@publira/utils/enum-table";
import { cacheLife, cacheTag } from "next/cache";

import { apiClient } from "./api-client";
import { tenantCacheTag } from "./cache-tag";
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

const SIGN_IN_PROVIDER_ENUM: Record<ConsoleSignInProvider, IdentityProvider> = {
  google: IdentityProvider.GOOGLE,
  microsoft: IdentityProvider.MICROSOFT,
};

/** `null` for a provider this build has no button for. */
export const toSignInProvider = (
  provider: IdentityProvider
): ConsoleSignInProvider | null =>
  findEnumValue(SIGN_IN_PROVIDER_ENUM, provider) ?? null;

export const fromSignInProvider = (
  provider: ConsoleSignInProvider
): IdentityProvider => SIGN_IN_PROVIDER_ENUM[provider];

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
 * The tag the sign-in options are filed under. A save of the console's sign-in
 * settings clears it, and so does one of the site's, whose clients the console
 * signs in with where it has none of its own.
 */
export const consoleSignInProvidersCacheTag = (tenantId: string): string =>
  tenantCacheTag(tenantId, "console-sign-in-providers");

/** The ways a tenant lets its members sign in to its console. */
export interface SignInOptions {
  /** One for each provider the console has a client for. */
  clients: SignInClient[];
  /** Whether a Tenant admin left the providers as the only ways in. */
  passwordSignInDisabled: boolean;
}

/**
 * How members of `tenantId` can sign in to its console.
 *
 * A failed read offers the password alone rather than failing the screen: the
 * API still refuses one that is turned off, and the form says so. The release
 * before this one's server does not have the RPC at all.
 *
 * `publiractl` turns the password sign-in on without clearing the tag, so the
 * entry is refetched once it is a minute old.
 */
export const getSignInOptions = async (
  tenantId: string
): Promise<SignInOptions> => {
  "use cache";
  cacheLife("minutes");
  cacheTag(consoleSignInProvidersCacheTag(tenantId));

  try {
    const response = await apiClient.auth.listSignInProviders({
      tenant: { tenantId },
    });

    return {
      clients: response.providers.flatMap(
        ({ clientId, directoryId, provider }) => {
          const name = toSignInProvider(provider);

          return name && clientId
            ? [{ clientId, directoryId, provider: name }]
            : [];
        }
      ),
      passwordSignInDisabled: response.passwordSignInDisabled,
    };
  } catch (error) {
    dropFailedCacheEntry();

    if (!isRpcError(error, Code.Unimplemented)) {
      console.warn("[web-admin] getSignInOptions failed", error);
    }

    return { clients: [], passwordSignInDisabled: false };
  }
};

/** The providers members of `tenantId` can sign in to its console with. */
export const getSignInClients = async (
  tenantId: string
): Promise<SignInClient[]> => {
  const { clients } = await getSignInOptions(tenantId);

  return clients;
};
