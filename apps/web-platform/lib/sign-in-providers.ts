import { Code, isRpcError } from "@publira/api-client/errors";
import { IdentityProvider } from "@publira/api-client/platform/auth";
import { dropFailedCacheEntry } from "@publira/utils/cached-read";
import { findEnumValue } from "@publira/utils/enum-table";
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

const SIGN_IN_PROVIDER_ENUM: Record<SignInProvider, IdentityProvider> = {
  google: IdentityProvider.GOOGLE,
  microsoft: IdentityProvider.MICROSOFT,
};

/** `null` for a provider this build has no button for. */
export const toSignInProvider = (
  provider: IdentityProvider
): SignInProvider | null =>
  findEnumValue(SIGN_IN_PROVIDER_ENUM, provider) ?? null;

export const fromSignInProvider = (
  provider: SignInProvider
): IdentityProvider => SIGN_IN_PROVIDER_ENUM[provider];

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

/** The tag the sign-in options are filed under, and a save of the sign-in settings clears. */
export const platformSignInProvidersCacheTag = "platform:sign-in-providers";

/** The ways the platform lets operators sign in. */
export interface SignInOptions {
  /** One for each provider the platform has a client for. */
  clients: SignInClient[];
  /** Whether a Super admin left the providers as the only ways in. */
  passwordSignInDisabled: boolean;
}

/**
 * How operators can sign in.
 *
 * A failed read offers the password alone rather than failing the screen: the
 * API still refuses one that is turned off, and the form says so.
 */
export const getSignInOptions = async (): Promise<SignInOptions> => {
  "use cache";
  cacheLife(SHARED_READ_CACHE_LIFE);
  cacheTag(platformSignInProvidersCacheTag);

  try {
    const response = await apiClient.auth.listSignInProviders({});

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
      console.warn("[web-platform] getSignInOptions failed", error);
    }

    return { clients: [], passwordSignInDisabled: false };
  }
};

/** The providers operators can sign in with. */
export const getSignInClients = async (): Promise<SignInClient[]> => {
  const { clients } = await getSignInOptions();

  return clients;
};
