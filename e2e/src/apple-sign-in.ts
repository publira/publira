import { answerSignIn, signIdToken } from "./id-token-sign-in";
import type { IdTokenOverrides, Stubbed } from "./id-token-sign-in";
import { APPLE_SIGN_IN_BASE_URL } from "./urls";

const APPLE_AUTHORIZATION_ENDPOINT = "https://appleid.apple.com/auth/authorize";

/** The Apple account a stubbed sign-in answers for. */
export interface AppleAccount {
  email: string;
  firstName: string;
  lastName: string;
  /** Apple's stable id for the account, which a link is keyed on. */
  subject: string;
}

/**
 * The claims of an ID token Apple issues, as a site's callback reads them. The
 * reader's name is not among them.
 */
interface AppleIdTokenClaims {
  aud: string | null;
  email: string;
  /** Apple sends the word where Google sends a boolean. */
  email_verified: "true" | "false";
  iss: string;
  nonce: string | null;
  sub: string;
}

/** What a stubbed Apple sign-in answers with. */
export interface AppleSignInOptions extends IdTokenOverrides {
  /**
   * Whether the reader has not signed in to the site with Apple before, which
   * is the only time Apple posts their name.
   */
  firstSignIn: boolean;
}

/**
 * Stand in for Apple's authorization endpoint, as `stubGoogleSignIn`
 * does for Google's. The answer leaves out the `code` the site also asks for:
 * the worker would exchange one with Apple itself.
 */
export const stubAppleSignIn = async (
  page: Stubbed,
  account: AppleAccount,
  {
    audience,
    firstSignIn,
    nonce,
    signer = APPLE_SIGN_IN_BASE_URL,
  }: AppleSignInOptions
): Promise<void> => {
  await page.unroute(`${APPLE_AUTHORIZATION_ENDPOINT}**`);
  await page.route(`${APPLE_AUTHORIZATION_ENDPOINT}**`, async (route) => {
    const request = new URL(route.request().url());

    const idToken = await signIdToken<AppleIdTokenClaims>(signer, {
      aud: audience ?? request.searchParams.get("client_id"),
      email: account.email,
      email_verified: "true",
      iss: "https://appleid.apple.com",
      nonce: nonce ?? request.searchParams.get("nonce"),
      sub: account.subject,
    });

    const { email, firstName, lastName } = account;

    await answerSignIn(
      route,
      request,
      idToken,
      firstSignIn
        ? { user: JSON.stringify({ email, name: { firstName, lastName } }) }
        : {}
    );
  });
};
