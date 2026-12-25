/**
 * The providers an operator can sign in to the console with besides a
 * password, which are fewer than readers can sign in to the site with. Kept
 * free of server-only imports, so a Client Component and `proxy.ts` can name
 * them too.
 */
export const CONSOLE_SIGN_IN_PROVIDERS = ["google", "microsoft"] as const;

export type ConsoleSignInProvider = (typeof CONSOLE_SIGN_IN_PROVIDERS)[number];

/** Proper nouns, the same in every locale. */
export const SIGN_IN_PROVIDER_NAMES: Record<ConsoleSignInProvider, string> = {
  google: "Google",
  microsoft: "Microsoft",
};

/**
 * The path a provider posts its answer to, which is registered with it. Under
 * `/api`, so one address serves every locale.
 */
export const consoleSignInCallbackPath = (
  provider: ConsoleSignInProvider
): string => `/api/v1/auth/${provider}/callback`;
