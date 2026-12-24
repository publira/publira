/**
 * Sending an operator to Google or Microsoft: the console sends them to the
 * provider's authorization endpoint, and the provider posts its answer back to
 * `signInCallbackPath`. The nonce the ID token has to carry and the state the
 * answer has to echo wait in a cookie sealed with the session key.
 */

import { randomBytes, timingSafeEqual } from "node:crypto";

import {
  decryptPayload,
  encryptPayload,
  resolveAuthSecret,
} from "@publira/web-session";
import {
  hostCookieAttributes,
  hostCookieDeletion,
  hostCookieName,
  readHostCookie,
} from "@publira/web-session/cookie-name";
import { cookies } from "next/headers";
import { z } from "zod";

import { sanitizeRedirectPath } from "./auth-shared";
import { getConsoleOrigin } from "./console-origin";
import { SIGN_IN_PROVIDERS, signInCallbackPath } from "./sign-in-provider";
import type { SignInProvider } from "./sign-in-provider";
import { getSignInClients } from "./sign-in-providers";
import type { SignInClient } from "./sign-in-providers";

/** Long enough to pick an account and approve, short enough to be spent. */
const SIGN_IN_COOKIE_MAX_AGE_SECONDS = 600;

/** A fresh random value for a nonce or a state. */
const signInSecret = (): string => randomBytes(32).toString("base64url");

/**
 * The session a provider's answer is used on. The answer is a POST from the
 * provider's site, which carries no `SameSite=Lax` cookie, so the session
 * cookie never reaches the callback.
 */
const sessionSchema = { accessToken: z.string().min(1) };

const signInPurposeSchema = z.discriminatedUnion("intent", [
  z.object({
    intent: z.literal("login"),
    nextPath: z.string().transform(sanitizeRedirectPath),
  }),
  /** Setting up a new account from the mailed link, whose token this is. */
  z.object({ intent: z.literal("setup"), token: z.string().min(1) }),
  /** The account to link, which still waits for proof of the operator. */
  z.object({ intent: z.literal("link"), ...sessionSchema }),
  /** That proof, given by signing in to an account linked before. */
  z.object({ intent: z.literal("link_confirm"), ...sessionSchema }),
  z.object({
    intent: z.literal("unlink"),
    target: z.enum(SIGN_IN_PROVIDERS),
    ...sessionSchema,
  }),
  z.object({
    /** Names the dialog the answer is for among the console's open tabs. */
    attempt: z.string().min(1),
    intent: z.literal("reauthenticate"),
    ...sessionSchema,
  }),
]);

/** What a sign-in to a provider is for. */
export type SignInPurpose = z.infer<typeof signInPurposeSchema>;

const signInRequestSchema = z.object({
  nonce: z.string().min(1),
  provider: z.enum(SIGN_IN_PROVIDERS),
  purpose: signInPurposeSchema,
  state: z.string().min(1),
});

export type SignInRequest = z.infer<typeof signInRequestSchema>;

export const SIGN_IN_REQUEST_COOKIE_NAME = hostCookieName(
  "publira_web_platform_sign_in"
);

/**
 * The attributes of a cookie a provider's answer has to arrive with.
 * `SameSite=None`, because a browser sends no `SameSite=Lax` cookie with a
 * POST from another site, and so `Secure` even in development.
 */
export const crossSiteCookieOptions = () =>
  ({
    ...hostCookieAttributes(),
    httpOnly: true,
    maxAge: SIGN_IN_COOKIE_MAX_AGE_SECONDS,
    sameSite: "none",
    secure: true,
  }) as const;

/** What to hand `cookies().delete()` for such a cookie. */
export const crossSiteCookieDeletion = (name: string) => ({
  ...hostCookieDeletion(name),
  secure: true,
});

/** The request this browser started, or `null` when it holds none to act on. */
export const readSignInRequest = async (): Promise<SignInRequest | null> => {
  const cookieStore = await cookies();
  const raw = readHostCookie(cookieStore, SIGN_IN_REQUEST_COOKIE_NAME)?.trim();

  if (!raw) {
    return null;
  }

  const parsed = signInRequestSchema.safeParse(
    await decryptPayload(raw, resolveAuthSecret(), "platform-sign-in-request")
  );

  return parsed.success ? parsed.data : null;
};

/** Spend the request, whatever the answer was. */
export const clearSignInRequest = async (): Promise<void> => {
  const cookieStore = await cookies();

  cookieStore.delete(crossSiteCookieDeletion(SIGN_IN_REQUEST_COOKIE_NAME));
};

/** Whether the state a provider echoed is the one this browser was given. */
export const isExpectedState = (expected: string, echoed: string): boolean => {
  const left = Buffer.from(expected);
  const right = Buffer.from(echoed);

  return left.length === right.length && timingSafeEqual(left, right);
};

/**
 * Microsoft's endpoint is the registered directory's own, so an account of
 * another directory is turned away there rather than by the API.
 */
const authorizationEndpoint = ({
  directoryId,
  provider,
}: SignInClient): string =>
  provider === "google"
    ? "https://accounts.google.com/o/oauth2/v2/auth"
    : `https://login.microsoftonline.com/${encodeURIComponent(directoryId)}/oauth2/v2.0/authorize`;

/**
 * Start a sign-in to `provider` for `purpose`: keep the nonce and the state
 * the answer is checked against, and answer the address to send the operator
 * to, or `null` when the platform has no client for the provider.
 *
 * **Server Actions only**, since it writes the cookie.
 */
export const startProviderSignIn = async (
  provider: SignInProvider,
  purpose: SignInPurpose
): Promise<string | null> => {
  const [clients, origin] = await Promise.all([
    getSignInClients(),
    getConsoleOrigin(),
  ]);

  const client = clients.find((candidate) => candidate.provider === provider);

  if (!(client && origin)) {
    return null;
  }

  const nonce = signInSecret();
  const state = signInSecret();

  const [cookieStore, sealed] = await Promise.all([
    cookies(),
    encryptPayload(
      { nonce, provider, purpose, state } satisfies SignInRequest,
      resolveAuthSecret(),
      "platform-sign-in-request"
    ),
  ]);

  cookieStore.set({
    ...crossSiteCookieOptions(),
    name: SIGN_IN_REQUEST_COOKIE_NAME,
    value: sealed,
  });

  const url = new URL(authorizationEndpoint(client));
  url.search = new URLSearchParams({
    nonce,
    state,
    client_id: client.clientId,
    redirect_uri: `${origin}${signInCallbackPath(provider)}`,
    response_mode: "form_post",
    response_type: "id_token",
    scope: "openid email profile",
  }).toString();

  return url.toString();
};
