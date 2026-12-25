/**
 * A Google or Microsoft account the operator has just signed in to and asked
 * to link, kept while the console asks for proof that it is them. The API
 * takes the account and the proof in one call, and the proof can itself be a
 * sign-in to another provider, which leaves the console once more.
 */

import { createHash } from "node:crypto";

import {
  decryptPayload,
  encryptPayload,
  resolveAuthSecret,
} from "@publira/web-session";
import {
  hostCookieName,
  readHostCookie,
} from "@publira/web-session/cookie-name";
import { cookies } from "next/headers";
import { z } from "zod";

import {
  crossSiteCookieDeletion,
  crossSiteCookieOptions,
} from "./provider-sign-in";
import { CONSOLE_SIGN_IN_PROVIDERS } from "./sign-in-provider";
import type { ProviderIdToken } from "./sign-in-providers";

export const PENDING_LINK_COOKIE_NAME = hostCookieName(
  "publira_web_admin_pending_link"
);

const pendingLinkSchema = z.object({
  idToken: z.string().min(1),
  nonce: z.string().min(1),
  provider: z.enum(CONSOLE_SIGN_IN_PROVIDERS),
  session: z.string().min(1),
});

/** Which session asked, without keeping a second copy of its token. */
const sessionDigest = (accessToken: string): string =>
  createHash("sha256").update(accessToken).digest("base64url");

const emailClaimSchema = z.object({ email: z.string().min(1).max(320) });

/**
 * The address in the ID token, for the operator to recognize the account by.
 * It is only shown: nothing here verifies the token, which the API does when
 * the account is linked.
 */
const emailOf = (idToken: string): string => {
  try {
    const parsed = emailClaimSchema.safeParse(
      JSON.parse(
        Buffer.from(idToken.split(".")[1] ?? "", "base64url").toString("utf-8")
      )
    );

    return parsed.success ? parsed.data.email : "";
  } catch {
    return "";
  }
};

export interface PendingLink {
  /** Empty when the token names no address. */
  email: string;
  identity: ProviderIdToken;
}

/**
 * Keep `identity` for the operator `accessToken` signed in.
 *
 * **Server Actions and Route Handlers only**, since it writes a cookie.
 */
export const writePendingLink = async (
  { idToken, nonce, provider }: ProviderIdToken,
  accessToken: string
): Promise<void> => {
  const sealed = await encryptPayload(
    {
      idToken,
      nonce,
      provider,
      session: sessionDigest(accessToken),
    } satisfies z.infer<typeof pendingLinkSchema>,
    resolveAuthSecret(),
    "admin-pending-link"
  );

  const cookieStore = await cookies();

  cookieStore.set({
    // The proof can be a provider's answer, which arrives from its own site.
    ...crossSiteCookieOptions(),
    name: PENDING_LINK_COOKIE_NAME,
    value: sealed,
  });
};

/**
 * The account waiting to be linked, or `null` when there is none or another
 * session asked for it: whoever signs in next in this browser is not offered
 * the account of the operator before them.
 */
export const readPendingLink = async (
  accessToken: string
): Promise<PendingLink | null> => {
  const cookieStore = await cookies();
  const raw = readHostCookie(cookieStore, PENDING_LINK_COOKIE_NAME)?.trim();

  if (!raw) {
    return null;
  }

  const parsed = pendingLinkSchema.safeParse(
    await decryptPayload(raw, resolveAuthSecret(), "admin-pending-link")
  );

  if (!parsed.success || parsed.data.session !== sessionDigest(accessToken)) {
    return null;
  }

  const { session: _session, ...identity } = parsed.data;

  return { email: emailOf(identity.idToken), identity };
};

/**
 * Drop the account once it has been linked, refused, or given up on.
 *
 * **Server Actions and Route Handlers only**, since it writes a cookie.
 */
export const clearPendingLink = async (): Promise<void> => {
  const cookieStore = await cookies();

  cookieStore.delete(crossSiteCookieDeletion(PENDING_LINK_COOKIE_NAME));
};
