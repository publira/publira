/**
 * The half-finished login a correct password, or a sign-in with Google or
 * Microsoft, earns when the account still owes a second factor.
 *
 * The API answers `Login` and `LoginWithIdToken` with a short-lived challenge
 * token instead of a session, and only the MFA RPCs accept it. The console has
 * to hand that token back to itself across a redirect and a form submission, so
 * it rides in a cookie sealed with the same key as the session cookie: the
 * browser holds it, but cannot read the token or forge a challenge of its own.
 * The URL is deliberately not used — a token in the query string survives in
 * history, in `Referer`, and in whatever the operator pastes into a chat
 * window.
 */

import { MfaChallengeKind, MfaMethod } from "@publira/api-client/admin/auth";
import type { AdminAuthServiceMfaChallenge } from "@publira/api-client/admin/auth";
import {
  hostCookieDeletion,
  hostCookieName,
  readHostCookie,
} from "@publira/cookie-name";
import { parseInstant } from "@publira/utils";
import {
  decryptPayload,
  encryptPayload,
  isSessionExpired,
  resolveAuthSecret,
  sessionCookieOptions,
  toCookieExpires,
} from "@publira/web-session";
import { cookies } from "next/headers";
import { z } from "zod";

import { sanitizeRedirectPath } from "./auth-shared";
import { isTenantIdFormat } from "./tenant-id-format";

export const MFA_CHALLENGE_COOKIE_NAME = hostCookieName(
  "publira_web_admin_mfa"
);

/** The path `/mfa` serves both challenge kinds from. */
export const MFA_PATH = "/mfa";

/**
 * What the challenge can still complete: a code from an authenticator the
 * account already has, or the enrollment this deployment requires of it.
 */
export const MFA_CHALLENGE_KINDS = ["verify", "enroll"] as const;

export type MfaChallengeKindName = (typeof MFA_CHALLENGE_KINDS)[number];

/**
 * The second factors a verify challenge can be answered with, which decide
 * what `/mfa` offers first. A recovery code answers the challenge whichever
 * of them the account holds.
 */
export const MFA_METHODS = ["totp", "passkey"] as const;

export type MfaMethodName = (typeof MFA_METHODS)[number];

/** A challenge a sign-in just earned, before it is stored. */
export interface IssuedMfaChallenge {
  challengeKind: MfaChallengeKindName;
  challengeToken: string;
  expiresAt: Temporal.Instant;
  methods: MfaMethodName[];
}

/**
 * The challenge kind as the console names it, or `null` for a kind this build
 * has no screen for — which is a sign-in it cannot finish, not one to wave
 * through on its first step alone.
 */
const toChallengeKindName = (
  kind: MfaChallengeKind
): MfaChallengeKindName | null => {
  if (kind === MfaChallengeKind.VERIFY) {
    return "verify";
  }

  if (kind === MfaChallengeKind.ENROLL) {
    return "enroll";
  }

  return null;
};

/**
 * The factors a challenge can be answered with, as the console names them. A
 * method this build has no screen for is left out rather than refused: the
 * recovery codes still answer the challenge on the code form.
 */
const toMethodNames = (methods: readonly MfaMethod[]): MfaMethodName[] =>
  methods.flatMap((method): MfaMethodName[] => {
    if (method === MfaMethod.TOTP) {
      return ["totp"];
    }

    if (method === MfaMethod.PASSKEY) {
      return ["passkey"];
    }

    return [];
  });

/** The challenge the API answered, or `null` for one the console cannot finish. */
export const toIssuedMfaChallenge = (
  challenge: Pick<
    AdminAuthServiceMfaChallenge,
    "expiresAt" | "kind" | "methods" | "token"
  >
): IssuedMfaChallenge | null => {
  const challengeKind = toChallengeKindName(challenge.kind);
  const challengeToken = challenge.token.trim();
  const expiresAt = parseInstant(challenge.expiresAt);

  return challengeKind && challengeToken && expiresAt
    ? {
        challengeKind,
        challengeToken,
        expiresAt,
        methods: toMethodNames(challenge.methods),
      }
    : null;
};

const mfaChallengeSchema = z.object({
  challengeToken: z.string().trim().min(1),
  // An expiry that is not an instant is no expiry: a stored challenge whose
  // deadline cannot be read is refused rather than treated as still valid.
  expiresAt: z
    .string()
    .trim()
    .refine((value) => parseInstant(value) !== null),
  kind: z.enum(MFA_CHALLENGE_KINDS),
  // A cookie sealed before the console read the methods carries none, which
  // `/mfa` answers with the code form it always offered.
  methods: z.array(z.enum(MFA_METHODS)).default([]),
  nextPath: z.string().transform(sanitizeRedirectPath),
  tenantId: z.string().trim().refine(isTenantIdFormat),
});

export type MfaChallenge = z.infer<typeof mfaChallengeSchema>;

/**
 * A challenge the operator has spent, kept without its token until it expires.
 *
 * Writing the session cookie makes Next.js render `/mfa` again in the Action's
 * own response, and that render needs the challenge's kind and destination to
 * keep showing the answer the Action returned: the recovery codes an
 * enrollment issued, or how many codes a recovery sign-in left.
 */
const finishedMfaChallengeSchema = mfaChallengeSchema
  .omit({ challengeToken: true })
  .extend({ finished: z.literal(true) });

const storedMfaChallengeSchema = z.union([
  mfaChallengeSchema,
  finishedMfaChallengeSchema,
]);

export type StoredMfaChallenge = z.infer<typeof storedMfaChallengeSchema>;

/**
 * The challenge this request carries, pending or finished, or `null` when there
 * is none.
 *
 * A cookie that no longer decrypts, one shaped like something else, and one
 * whose challenge has run out are all the same answer: the operator has to
 * sign in again. Reads `cookies()`, so callers sit inside a `<Suspense>`
 * boundary and never inside a `"use cache"` scope.
 */
export const readStoredMfaChallenge =
  async (): Promise<StoredMfaChallenge | null> => {
    const cookieStore = await cookies();
    const raw = readHostCookie(cookieStore, MFA_CHALLENGE_COOKIE_NAME)?.trim();

    if (!raw) {
      return null;
    }

    const payload = await decryptPayload(
      raw,
      resolveAuthSecret(),
      "admin-mfa-challenge"
    );

    const parsed = storedMfaChallengeSchema.safeParse(payload);

    if (!parsed.success || isSessionExpired(parsed.data.expiresAt)) {
      return null;
    }

    return parsed.data;
  };

/** The pending challenge this request carries, or `null` when there is none to act on. */
export const readMfaChallenge = async (): Promise<MfaChallenge | null> => {
  const stored = await readStoredMfaChallenge();

  return stored && "challengeToken" in stored ? stored : null;
};

/**
 * Store the challenge for the screens that finish it.
 *
 * **Server Actions and Route Handlers only** — writing a cookie needs a
 * response whose headers are still open. The cookie expires with the challenge
 * itself, so a browser left on the code entry screen stops carrying a token the
 * API would refuse anyway.
 */
export const writeMfaChallenge = async (
  challenge: StoredMfaChallenge
): Promise<void> => {
  const expiresAt = parseInstant(challenge.expiresAt);

  if (!expiresAt) {
    // The caller built this from a timestamp the API just answered, so a value
    // that is not an instant is a bug here rather than a challenge to store
    // without knowing when it stops being one.
    throw new Error("mfa challenge expiry is not an instant");
  }

  const sealed = await encryptPayload(
    challenge,
    resolveAuthSecret(),
    "admin-mfa-challenge"
  );

  const cookieStore = await cookies();

  cookieStore.set({
    ...sessionCookieOptions(toCookieExpires(expiresAt)),
    name: MFA_CHALLENGE_COOKIE_NAME,
    value: sealed,
  });
};

/**
 * Mark the challenge spent by a submission whose answer `/mfa` still has to
 * show, dropping the token the API will not accept again.
 *
 * **Server Actions only**, for the same reason as {@link writeMfaChallenge}.
 */
export const finishMfaChallenge = async ({
  challengeToken: _spent,
  ...challenge
}: MfaChallenge): Promise<void> => {
  await writeMfaChallenge({ ...challenge, finished: true });
};

/**
 * Drop the challenge once it has been abandoned, or spent by a submission that
 * leaves `/mfa`.
 *
 * **Server Actions only**, for the same reason as {@link writeMfaChallenge}.
 */
export const clearMfaChallenge = async (): Promise<void> => {
  const cookieStore = await cookies();

  cookieStore.delete(hostCookieDeletion(MFA_CHALLENGE_COOKIE_NAME));
};
