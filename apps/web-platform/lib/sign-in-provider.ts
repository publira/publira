/**
 * The providers an operator can sign in with besides a password. Kept free of
 * server-only imports, so a Client Component and `proxy.ts` can name them too.
 */
export const SIGN_IN_PROVIDERS = ["google", "microsoft"] as const;

export type SignInProvider = (typeof SIGN_IN_PROVIDERS)[number];

/** Proper nouns, the same in every locale. */
export const SIGN_IN_PROVIDER_NAMES: Record<SignInProvider, string> = {
  google: "Google",
  microsoft: "Microsoft",
};

/**
 * The path a provider posts its answer to, which is registered with it. Under
 * `/api`, so one address serves every locale.
 */
export const signInCallbackPath = (provider: SignInProvider): string =>
  `/api/v1/auth/${provider}/callback`;
