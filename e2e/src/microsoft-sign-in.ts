import { answerSignIn, signIdToken } from "./id-token-sign-in";
import type { IdTokenOverrides, Stubbed } from "./id-token-sign-in";
import { MICROSOFT_SIGN_IN_BASE_URL } from "./urls";

/** For the accounts of any directory (`common`), or of the one it names. */
const MICROSOFT_AUTHORIZATION_ENDPOINT =
  "https://login.microsoftonline.com/*/oauth2/v2.0/authorize";

/** The Microsoft account a stubbed sign-in answers for. */
export interface MicrosoftAccount {
  /** The directory the account is in, its `tid`. */
  directoryId: string;
  /** Absent for an account whose token carries no address. */
  email?: string;
  name: string;
  /** The account's id in its directory, its `oid`. */
  objectId: string;
}

/** The claims of an ID token Microsoft issues, as a site's callback reads them. */
interface MicrosoftIdTokenClaims {
  aud: string | null;
  email?: string;
  iss: string;
  name: string;
  nonce: string | null;
  oid: string;
  sub: string;
  tid: string;
  /** Whether the owner of the address's domain is verified. */
  xms_edov?: boolean;
}

/** What a stubbed Microsoft sign-in answers with. */
export interface MicrosoftSignInOptions extends Pick<
  IdTokenOverrides,
  "signer"
> {
  /** Whether the token says the owner of the address's domain is verified. */
  domainOwnerVerified: boolean;
}

/**
 * Stand in for Microsoft's authorization endpoint, as `stubGoogleSignIn`
 * does for Google's. With `domainOwnerVerified`, the token says so in
 * `xms_edov`, the claim an app registration has to ask for; without it, the
 * token leaves the claim out.
 */
export const stubMicrosoftSignIn = async (
  page: Stubbed,
  account: MicrosoftAccount,
  {
    domainOwnerVerified,
    signer = MICROSOFT_SIGN_IN_BASE_URL,
  }: MicrosoftSignInOptions
): Promise<void> => {
  await page.unroute(`${MICROSOFT_AUTHORIZATION_ENDPOINT}**`);
  await page.route(`${MICROSOFT_AUTHORIZATION_ENDPOINT}**`, async (route) => {
    const request = new URL(route.request().url());

    const idToken = await signIdToken<MicrosoftIdTokenClaims>(signer, {
      aud: request.searchParams.get("client_id"),
      email: account.email,
      iss: `https://login.microsoftonline.com/${account.directoryId}/v2.0`,
      name: account.name,
      nonce: request.searchParams.get("nonce"),
      oid: account.objectId,
      sub: `pairwise-${account.objectId}`,
      tid: account.directoryId,
      xms_edov: domainOwnerVerified || undefined,
    });

    await answerSignIn(route, request, idToken);
  });
};
