import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import {
  ACCOUNT_LIFECYCLE_REPLAY_PASSWORD,
  ACCOUNT_LIFECYCLE_RESET_PASSWORD,
  ACCOUNT_LIFECYCLE_SIGNUP,
} from "./scenarios/account-lifecycle";
import { SEED_ADMIN } from "./scenarios/admin-publish";
import { EMAIL_REJECTION_READER } from "./scenarios/email-rejection";
import { SEED_MEMBER } from "./scenarios/member-announcements";
import { MEMBER_SETTINGS_NEW_PASSWORD } from "./scenarios/member-settings";
import {
  ADMIN_OPERATOR_SETTINGS_MAILGUN_SIGNING_KEY,
  ADMIN_OPERATOR_SETTINGS_SES_WEBHOOK_TOKEN,
} from "./scenarios/operator-settings";
import {
  MAILGUN_SIGNING_KEY,
  SES_WEBHOOK_TOKEN,
} from "./scenarios/platform-mail-events";
import { SETUP_OPERATOR } from "./scenarios/platform-setup";
import { SEED_PLATFORM_SUPER_ADMIN } from "./scenarios/platform-tenants";
import { SIGNUP_CONSENT_READER } from "./scenarios/signup-consent";
import { TENANT_MEMBERS_INVITEE } from "./scenarios/tenant-members";
import { e2eRunDir } from "./server-log";
import {
  ADMIN_SESSION_COOKIE_NAME,
  HOST_SESSION_COOKIE_NAME,
  PLATFORM_SESSION_COOKIE_NAME,
} from "./session";

/** A value no process of the stack may write to its log, and what it is. */
export interface KnownSecret {
  name: string;
  value: string;
}

/**
 * The SMTP password `platform.services.docs-screenshots.spec.ts` saves on the
 * platform's email settings, the one SMTP password a run sends: the stack's
 * Mailpit takes none, so the seed saves none.
 */
export const SAVED_SMTP_PASSWORD = "docs-screenshots-password";

const SESSION_COOKIE_NAMES = new Set([
  ADMIN_SESSION_COOKIE_NAME,
  HOST_SESSION_COOKIE_NAME,
  PLATFORM_SESSION_COOKIE_NAME,
]);

/**
 * Where the session cookies the specs were issued are kept for the log check,
 * one file per value. A spec and the `server-logs` teardown run in different
 * worker processes, so the run directory is what they share.
 */
const issuedSessionCookieDir = (): string =>
  path.join(e2eRunDir(), "issued-session-cookies");

/**
 * Keep the value of every console or site session cookie among `cookies`, so
 * the `server-logs` teardown can refuse a log that carries one. The sign-in
 * helpers call this once the sign-in they drove has redirected.
 *
 * A file is named after the digest of its value, so a session recorded twice
 * is kept once and concurrent workers never write the same file with two
 * contents.
 */
export const recordIssuedSessionCookies = async (
  cookies: readonly { name: string; value: string }[]
): Promise<void> => {
  const values = cookies.flatMap((cookie) =>
    SESSION_COOKIE_NAMES.has(cookie.name) ? [cookie.value] : []
  );

  if (values.length === 0) {
    return;
  }

  const dir = issuedSessionCookieDir();
  await mkdir(dir, { recursive: true });
  await Promise.all(
    values.map((value) =>
      writeFile(
        path.join(dir, createHash("sha256").update(value).digest("hex")),
        value
      )
    )
  );
};

const readIssuedSessionCookies = async (): Promise<string[]> => {
  const dir = issuedSessionCookieDir();
  // A run in which no spec signed in has not made the directory.
  await mkdir(dir, { recursive: true });
  const files = await readdir(dir);

  return await Promise.all(
    files.map((file) => readFile(path.join(dir, file), "utf-8"))
  );
};

/** The value of an environment variable `e2e/scripts/lib.sh` exports. */
const exported = (name: string): string => {
  const value = process.env[name]?.trim();

  if (!value) {
    throw new Error(
      `${name} is unset: run the suite through \`pnpm test:e2e\`, which sources e2e/scripts/lib.sh`
    );
  }

  return value;
};

/**
 * Every secret the stack knows: the passwords of the seed accounts and of the
 * scenario accounts, including the ones a spec changes a password to, the SMTP
 * password and the mail event credentials a spec saves, the credentials `e2e/scripts/lib.sh` hands the
 * processes, and the session cookies the specs were issued.
 *
 * A password a spec types without a scenario constant — a wrong one, or one
 * only that spec signs up with — is not among them.
 */
export const knownSecrets = async (): Promise<KnownSecret[]> => {
  const passwords = new Set([
    SEED_ADMIN.password,
    SEED_MEMBER.password,
    SEED_PLATFORM_SUPER_ADMIN.password,
    ACCOUNT_LIFECYCLE_REPLAY_PASSWORD,
    ACCOUNT_LIFECYCLE_RESET_PASSWORD,
    ACCOUNT_LIFECYCLE_SIGNUP.password,
    EMAIL_REJECTION_READER.password,
    MEMBER_SETTINGS_NEW_PASSWORD,
    SETUP_OPERATOR.password,
    SIGNUP_CONSENT_READER.password,
    TENANT_MEMBERS_INVITEE.password,
  ]);

  // `<id>:<base64 key>` pairs, comma-separated; the key is the secret.
  const encryptionKeys = exported("PUBLIRA_SECRET_ENCRYPTION_KEYS")
    .split(",")
    .map((entry) => entry.slice(entry.indexOf(":") + 1).trim())
    .filter((key) => key !== "");

  const sessionCookies = await readIssuedSessionCookies();

  return [
    ...[...passwords].map((value) => ({
      name: `the account password "${value}"`,
      value,
    })),
    { name: "the SMTP password", value: SAVED_SMTP_PASSWORD },
    { name: "the Mailgun webhook signing key", value: MAILGUN_SIGNING_KEY },
    { name: "the Amazon SES webhook token", value: SES_WEBHOOK_TOKEN },
    {
      name: "the tenant's Mailgun webhook signing key",
      value: ADMIN_OPERATOR_SETTINGS_MAILGUN_SIGNING_KEY,
    },
    {
      name: "the tenant's Amazon SES webhook token",
      value: ADMIN_OPERATOR_SETTINGS_SES_WEBHOOK_TOKEN,
    },
    {
      name: "the storage secret key",
      value: exported("AWS_SECRET_ACCESS_KEY"),
    },
    {
      name: "the web service token",
      value: exported("PUBLIRA_WEB_SERVICE_TOKEN"),
    },
    {
      name: "the platform service token",
      value: exported("PUBLIRA_PLATFORM_SERVICE_TOKEN"),
    },
    {
      name: "the revalidate token",
      value: exported("PUBLIRA_REVALIDATE_TOKEN"),
    },
    {
      name: "the web session secret",
      value: exported("PUBLIRA_AUTH_SECRET"),
    },
    {
      name: "the access token signing secret",
      value: exported("PUBLIRA_AUTH_JWT_SECRET"),
    },
    ...encryptionKeys.map((value) => ({
      name: "a secret encryption key",
      value,
    })),
    ...sessionCookies.map((value) => ({
      name: "an issued session cookie",
      value,
    })),
  ];
};
