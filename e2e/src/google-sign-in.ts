import { answerSignIn, signIdToken } from "./id-token-sign-in";
import type { IdTokenOverrides, Stubbed } from "./id-token-sign-in";
import { GOOGLE_SIGN_IN_BASE_URL } from "./urls";

const GOOGLE_AUTHORIZATION_ENDPOINT =
  "https://accounts.google.com/o/oauth2/v2/auth";

/** The Google account a stubbed sign-in answers for. */
export interface GoogleAccount {
  email: string;
  name: string;
  /** Google's stable id for the account, which a link is keyed on. */
  subject: string;
}

/** The claims of an ID token Google issues, as a site's callback reads them. */
interface GoogleIdTokenClaims {
  aud: string | null;
  email: string;
  email_verified: boolean;
  iss: string;
  name: string;
  nonce: string | null;
  sub: string;
}

/** What a stubbed Google sign-in changes in the ID token it answers with. */
export interface GoogleSignInOverrides extends IdTokenOverrides {
  /** `false` for an address Google does not vouch for. */
  emailVerified?: boolean;
}

/**
 * Stand in for Google's authorization endpoint: the reader is signed in as
 * `account` at once, and the answer is posted to the site's callback with an
 * ID token for the client and nonce the site asked with, vouching for the
 * account's address. `overrides` replaces any of those, for a token the API
 * must refuse.
 */
export const stubGoogleSignIn = async (
  page: Stubbed,
  account: GoogleAccount,
  {
    audience,
    emailVerified = true,
    nonce,
    signer = GOOGLE_SIGN_IN_BASE_URL,
  }: GoogleSignInOverrides = {}
): Promise<void> => {
  await page.unroute(`${GOOGLE_AUTHORIZATION_ENDPOINT}**`);
  await page.route(`${GOOGLE_AUTHORIZATION_ENDPOINT}**`, async (route) => {
    const request = new URL(route.request().url());

    const idToken = await signIdToken<GoogleIdTokenClaims>(signer, {
      aud: audience ?? request.searchParams.get("client_id"),
      email: account.email,
      email_verified: emailVerified,
      iss: "https://accounts.google.com",
      name: account.name,
      nonce: nonce ?? request.searchParams.get("nonce"),
      sub: account.subject,
    });

    await answerSignIn(route, request, idToken);
  });
};
