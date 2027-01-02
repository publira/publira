import type { GoogleAccount } from "../google-sign-in";
import type { MicrosoftAccount } from "../microsoft-sign-in";

/**
 * The Platform Console sign-in E2E: the clients it registers, the operator of
 * `db/seeds/scenarios/910_platform_sign_in.sql`, and the provider accounts the
 * stubs answer for.
 */

export const PLATFORM_SIGN_IN_SCENARIO = "910_platform_sign_in";

/** Password hash is the same as `platformpass`. */
export const PLATFORM_SIGN_IN_OPERATOR = {
  email: "platform-sign-in@example.com",
  name: "Platform Sign-in E2E Operator",
  password: "platformpass",
  publicId: "PsgnPFUSAAA1",
} as const;

export const PLATFORM_GOOGLE_CLIENT_ID =
  "123456789012-publirae2e.apps.googleusercontent.com";

export const PLATFORM_MICROSOFT_CLIENT_ID =
  "11111111-2222-4333-8444-555555555555";

/** The directory the client is registered in, and its accounts are in. */
export const PLATFORM_MICROSOFT_DIRECTORY_ID =
  "66666666-7777-4888-9999-000000000000";

/** A Google account of `name`, under an address no operator is added with. */
export const platformGoogleAccount = (name: string): GoogleAccount => ({
  name,
  email: `${name}@google.example`,
  subject: `google-${name}`,
});

/** An account of the client's directory, whose `oid` is `objectId`. */
export const platformMicrosoftAccount = (
  name: string,
  objectId: string
): MicrosoftAccount => ({
  name,
  objectId,
  directoryId: PLATFORM_MICROSOFT_DIRECTORY_ID,
  email: `${name}@microsoft.example`,
});
