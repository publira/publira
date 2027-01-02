import type { GoogleAccount } from "../google-sign-in";
import type { MicrosoftAccount } from "../microsoft-sign-in";

/**
 * Records created by `db/seeds/scenarios/940_console_sign_in.sql`, the
 * console-only clients the suite registers, and the provider accounts the
 * stubs answer for. Re-applying the file deletes the tenant and writes it
 * again.
 */

export const CONSOLE_SIGN_IN_SCENARIO = "940_console_sign_in";

export const CONSOLE_SIGN_IN_TENANT = {
  id: "018f1940-0001-7000-8000-000000000001",
  publicId: "CsgnTNNTAAA1",
} as const;

/**
 * Tenant admin of that tenant, whose Google account was linked for the console.
 * Password hash is the same as `adminpass`.
 */
export const CONSOLE_SIGN_IN_ADMIN = {
  email: "console-sign-in-admin@example.com",
  password: "adminpass",
} as const;

/** Editor of that tenant, whose Google account was linked on the site. */
export const CONSOLE_SIGN_IN_EDITOR = {
  email: "console-sign-in-editor@example.com",
  password: "adminpass",
} as const;

/** The name the stubs answer the admin's Google account under. */
export const CONSOLE_SIGN_IN_ADMIN_ACCOUNT = "console-sign-in-admin";

/** The name the stubs answer the editor's provider accounts under. */
export const CONSOLE_SIGN_IN_EDITOR_ACCOUNT = "console-sign-in-editor";

export const CONSOLE_GOOGLE_CLIENT_ID =
  "123456789012-console.apps.googleusercontent.com";

export const CONSOLE_MICROSOFT_CLIENT_ID =
  "11111111-2222-4333-8444-666666666666";

/** The directory the client is registered in, and its accounts are in. */
export const CONSOLE_MICROSOFT_DIRECTORY_ID =
  "66666666-7777-4888-9999-111111111111";

/** The Google account of `name`, under an address no member is invited by. */
export const consoleGoogleAccount = (name: string): GoogleAccount => ({
  name,
  email: `${name}@google.example`,
  subject: `google-${name}`,
});

/** An account of the client's directory, whose `oid` is `objectId`. */
export const consoleMicrosoftAccount = (
  name: string,
  objectId: string
): MicrosoftAccount => ({
  name,
  objectId,
  directoryId: CONSOLE_MICROSOFT_DIRECTORY_ID,
  email: `${name}@microsoft.example`,
});
