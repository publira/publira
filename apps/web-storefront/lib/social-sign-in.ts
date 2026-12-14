/**
 * Signing a reader in with Apple or Google: the site sends the reader to the
 * provider's authorization endpoint, and the provider posts its answer back to
 * {@link signInCallbackPath}. The nonce the ID token has to carry and the state
 * the answer has to echo wait in a cookie sealed with the session key.
 */

import { randomBytes, timingSafeEqual } from "node:crypto";

import type { Locale } from "@publira/i18n";
import {
  decryptPayload,
  encryptPayload,
  resolveAuthSecret,
} from "@publira/web-session";
import {
  hostCookieAttributes,
  hostCookieDeletions,
  hostCookieName,
  hostCookieWrites,
  readHostCookie,
} from "@publira/web-session/cookie-name";
import { cookies } from "next/headers";
import { z } from "zod";

import { returnToFormSchema } from "./auth-input";
import { localeFormSchema } from "./locale-form";
import { SIGN_IN_PROVIDERS } from "./sign-in-provider";
import type { SignInProvider } from "./sign-in-provider";
import { isTenantIdFormat } from "./tenant-id-format";

const signInCookieReturnToSchema = z
  .string()
  .refine((returnTo) => returnToFormSchema.parse(returnTo) === returnTo);

/**
 * What the fresh sign-in is for: signing in, confirming that an account
 * without a password is to be deleted, to move to another address, to turn
 * two-step verification off, to add or remove a passkey, or to unlink a
 * provider, or linking the provider account to the signed-in reader's.
 */
export const SIGN_IN_INTENTS = [
  "login",
  "delete",
  "email_change",
  "link",
  "mfa_disable",
  "passkey_add",
  "passkey_remove",
  "identity_unlink",
] as const;

export type SignInIntent = (typeof SIGN_IN_INTENTS)[number];

const AUTHORIZATION_ENDPOINTS: Record<SignInProvider, string> = {
  apple: "https://appleid.apple.com/auth/authorize",
  google: "https://accounts.google.com/o/oauth2/v2/auth",
};

/** Long enough to pick an account and approve, short enough to be spent. */
const SIGN_IN_COOKIE_MAX_AGE_SECONDS = 600;

/**
 * The path a provider posts its answer to, which the tenant registers with it.
 * Under `/api`, so one address serves every locale.
 */
export const signInCallbackPath = (provider: SignInProvider): string =>
  `/api/v1/auth/${provider}/callback`;

/** A fresh random value for a nonce or a state. */
export const signInSecret = (): string => randomBytes(32).toString("base64url");

/**
 * Where the reader is sent to sign in. Apple is also asked for a code, which
 * the API keeps to revoke the link with later.
 */
export const buildAuthorizationUrl = ({
  clientId,
  nonce,
  provider,
  redirectUri,
  state,
}: {
  clientId: string;
  nonce: string;
  provider: SignInProvider;
  redirectUri: string;
  state: string;
}): string => {
  const url = new URL(AUTHORIZATION_ENDPOINTS[provider]);
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_mode: "form_post",
    response_type: provider === "apple" ? "code id_token" : "id_token",
    scope: provider === "apple" ? "name email" : "openid email profile",
    nonce,
    state,
  }).toString();

  return url.toString();
};

export const SIGN_IN_REQUEST_COOKIE_NAME = hostCookieName(
  "publira_web_storefront_sign_in"
);

/**
 * Where the request is kept: at `/`, which a `__Host-` name requires, under its
 * prefixed name, and at the callback's path under its plain name, where the
 * release before reads it.
 */
const signInRequestPath = (name: string): string =>
  name === SIGN_IN_REQUEST_COOKIE_NAME ? "/" : "/api/v1/auth";

const signInRequestSchema = z.object({
  accessToken: z.string().min(1).optional(),
  emailChange: z
    .object({ currentEmail: z.string(), newEmail: z.string() })
    .optional(),
  intent: z.enum(SIGN_IN_INTENTS),
  locale: localeFormSchema,
  mfaCode: z.string().min(1).optional(),
  nonce: z.string().min(1),
  provider: z.enum(SIGN_IN_PROVIDERS),
  redirectUri: z.url(),
  returnTo: signInCookieReturnToSchema,
  state: z.string().min(1),
  target: z.string().min(1).max(64).optional(),
  tenantId: z.string().refine(isTenantIdFormat),
});

export interface SignInRequest {
  /**
   * The session a deletion or an email change is confirmed for, or a provider
   * account is linked to. The provider's POST carries no `SameSite=Lax`
   * cookie, so the session cookie never reaches the callback.
   */
  accessToken?: string;
  /**
   * The addresses an email change was asked with, which wait here while the
   * reader is at the provider.
   */
  emailChange?: { currentEmail: string; newEmail: string };
  intent: SignInIntent;
  locale: Locale;
  /**
   * The code that turns two-step verification off, typed before the reader
   * left for the provider. The API takes it with the provider's sign-in, in
   * one request.
   */
  mfaCode?: string;
  nonce: string;
  provider: SignInProvider;
  redirectUri: string;
  returnTo: string;
  state: string;
  /**
   * What a removal or an unlink confirmed by this sign-in acts on: the
   * passkey's id, or the provider to unlink, which is not always the one
   * signed in to.
   */
  target?: string;
  tenantId: string;
}

/**
 * Keep the request a provider's answer is checked against. `SameSite=None`,
 * because the answer is a POST from the provider's site, which a browser sends
 * no `SameSite=Lax` cookie with, and so `Secure` even in development.
 */
export const writeSignInRequest = async (
  request: SignInRequest
): Promise<void> => {
  const sealed = await encryptPayload(
    request,
    resolveAuthSecret(),
    "storefront-sign-in-request"
  );

  const cookieStore = await cookies();

  for (const cookie of hostCookieWrites({
    ...hostCookieAttributes(),
    httpOnly: true,
    maxAge: SIGN_IN_COOKIE_MAX_AGE_SECONDS,
    name: SIGN_IN_REQUEST_COOKIE_NAME,
    sameSite: "none",
    secure: true,
    value: sealed,
  })) {
    cookieStore.set({ ...cookie, path: signInRequestPath(cookie.name) });
  }
};

/** The request this browser started, or `null` when it holds none to act on. */
export const readSignInRequest = async (): Promise<SignInRequest | null> => {
  const cookieStore = await cookies();
  const raw = readHostCookie(cookieStore, SIGN_IN_REQUEST_COOKIE_NAME)?.trim();

  if (!raw) {
    return null;
  }

  const parsed = signInRequestSchema.safeParse(
    await decryptPayload(raw, resolveAuthSecret(), "storefront-sign-in-request")
  );

  return parsed.success ? parsed.data : null;
};

/** Spend the request, whatever the answer was. */
export const clearSignInRequest = async (): Promise<void> => {
  const cookieStore = await cookies();

  for (const cookie of hostCookieDeletions(SIGN_IN_REQUEST_COOKIE_NAME)) {
    cookieStore.delete({
      ...cookie,
      path: signInRequestPath(cookie.name),
      secure: true,
    });
  }
};

/** Whether the state a provider echoed is the one this browser was given. */
export const isExpectedState = (expected: string, echoed: string): boolean => {
  const left = Buffer.from(expected);
  const right = Buffer.from(echoed);

  return left.length === right.length && timingSafeEqual(left, right);
};

export const PENDING_SIGN_UP_COOKIE_NAME = hostCookieName(
  "publira_web_storefront_sign_up"
);

const pendingSignUpSchema = z.object({
  authorizationCode: z.string(),
  idToken: z.string().min(1),
  locale: localeFormSchema,
  name: z.string(),
  nonce: z.string().min(1),
  provider: z.enum(SIGN_IN_PROVIDERS),
  redirectUri: z.string(),
  returnTo: signInCookieReturnToSchema,
  tenantId: z.string().refine(isTenantIdFormat),
});

/**
 * A first sign-in the API holds back until the reader agrees to the tenant's
 * terms. The nonce is still unspent, so the same token is sent again.
 */
export interface PendingSignUp {
  authorizationCode: string;
  idToken: string;
  locale: Locale;
  name: string;
  nonce: string;
  provider: SignInProvider;
  redirectUri: string;
  returnTo: string;
  tenantId: string;
}

/**
 * Shorter than the five minutes Apple's authorization code lives, since the
 * API exchanges the code only once the account is created.
 */
const PENDING_SIGN_UP_MAX_AGE_SECONDS = 240;

/** Keep the sign-in waiting for consent; both ends of it are on this site. */
export const writePendingSignUp = async (
  pending: PendingSignUp
): Promise<void> => {
  const sealed = await encryptPayload(
    pending,
    resolveAuthSecret(),
    "storefront-pending-sign-up"
  );

  const cookieStore = await cookies();

  for (const cookie of hostCookieWrites({
    httpOnly: true,
    maxAge: PENDING_SIGN_UP_MAX_AGE_SECONDS,
    ...hostCookieAttributes(),
    name: PENDING_SIGN_UP_COOKIE_NAME,
    sameSite: "lax",
    value: sealed,
  })) {
    cookieStore.set(cookie);
  }
};

export const readPendingSignUp = async (): Promise<PendingSignUp | null> => {
  const cookieStore = await cookies();
  const raw = readHostCookie(cookieStore, PENDING_SIGN_UP_COOKIE_NAME)?.trim();

  if (!raw) {
    return null;
  }

  const parsed = pendingSignUpSchema.safeParse(
    await decryptPayload(raw, resolveAuthSecret(), "storefront-pending-sign-up")
  );

  return parsed.success ? parsed.data : null;
};

export const clearPendingSignUp = async (): Promise<void> => {
  const cookieStore = await cookies();

  for (const cookie of hostCookieDeletions(PENDING_SIGN_UP_COOKIE_NAME)) {
    cookieStore.delete(cookie);
  }
};
