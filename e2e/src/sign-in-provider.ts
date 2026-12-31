import type { BrowserContext, Page, Route } from "@playwright/test";

import { SIGN_IN_PROVIDER_BASE_URL } from "./urls";

const APPLE_AUTHORIZATION_ENDPOINT = "https://appleid.apple.com/auth/authorize";

const GOOGLE_AUTHORIZATION_ENDPOINT =
  "https://accounts.google.com/o/oauth2/v2/auth";

/** For the accounts of any directory (`common`), or of the one it names. */
const MICROSOFT_AUTHORIZATION_ENDPOINT =
  "https://login.microsoftonline.com/*/oauth2/v2.0/authorize";

/** The Apple account a stubbed sign-in answers for. */
export interface AppleAccount {
  email: string;
  firstName: string;
  lastName: string;
  /** Apple's stable id for the account, which a link is keyed on. */
  subject: string;
}

/** The Google account a stubbed sign-in answers for. */
export interface GoogleAccount {
  email: string;
  name: string;
  /** Google's stable id for the account, which a link is keyed on. */
  subject: string;
}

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

/**
 * The claims of an ID token Apple issues, as a site's callback reads them. The
 * reader's name is not among them.
 */
export interface AppleIdTokenClaims {
  aud: string | null;
  email: string;
  /** Apple sends the word where Google sends a boolean. */
  email_verified: "true" | "false";
  iss: string;
  nonce: string | null;
  sub: string;
}

/** The claims of an ID token Google issues, as a site's callback reads them. */
export interface GoogleIdTokenClaims {
  aud: string | null;
  email: string;
  email_verified: boolean;
  iss: string;
  name: string;
  nonce: string | null;
  sub: string;
}

/** The claims of an ID token Microsoft issues, as a site's callback reads them. */
export interface MicrosoftIdTokenClaims {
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

/**
 * Sign the ID token a provider would have issued, with the key the E2E stack's
 * server trusts in place of the provider's.
 */
export const signIdToken = async (
  claims: AppleIdTokenClaims | GoogleIdTokenClaims | MicrosoftIdTokenClaims
): Promise<string> => {
  const response = await fetch(`${SIGN_IN_PROVIDER_BASE_URL}/id-tokens`, {
    body: JSON.stringify(claims),
    method: "POST",
  });

  if (!response.ok) {
    throw new Error(`sign-in-provider refused the claims: ${response.status}`);
  }

  return response.text();
};

/**
 * The domains on the disposable-domain list the stack names in the platform
 * policy, as the stand-in serves them to publira server.
 */
export const disposableEmailDomains = async (): Promise<string[]> => {
  const response = await fetch(
    `${SIGN_IN_PROVIDER_BASE_URL}/disposable-email-domains`
  );

  if (!response.ok) {
    throw new Error(
      `sign-in-provider did not serve the disposable domain list: ${response.status}`
    );
  }

  const list = await response.text();

  return list
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
};

const escapeAttribute = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;");

/** What `response_mode=form_post` answers with: a form that posts itself. */
const formPostPage = (action: string, fields: Record<string, string>) => `
<!doctype html>
<form method="post" action="${escapeAttribute(action)}">
  ${Object.entries(fields)
    .map(
      ([name, value]) =>
        `<input type="hidden" name="${name}" value="${escapeAttribute(value)}">`
    )
    .join("\n  ")}
</form>
<script>document.forms[0].submit();</script>
`;

/** What a stubbed sign-in changes in the ID token it answers with. */
export interface IdTokenOverrides {
  /** Replaces the client the site asked with, for a token issued to another. */
  audience?: string;
  /** `false` for an address Google does not vouch for. */
  emailVerified?: boolean;
  /** Replaces the nonce the site asked with, for a token of another request. */
  nonce?: string;
}

/**
 * What a stub answers for: one page, or every page of a context, for a sign-in
 * that opens in a window of its own.
 */
type Stubbed = BrowserContext | Page;

/**
 * Post `idToken`, and any `fields` the provider sends beside it, to the
 * callback the authorization `request` names.
 */
const answerSignIn = (
  route: Route,
  request: URL,
  idToken: string,
  fields: Record<string, string> = {}
) =>
  route.fulfill({
    body: formPostPage(request.searchParams.get("redirect_uri") ?? "", {
      ...fields,
      id_token: idToken,
      state: request.searchParams.get("state") ?? "",
    }),
    contentType: "text/html",
  });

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
  { audience, emailVerified = true, nonce }: IdTokenOverrides = {}
): Promise<void> => {
  await page.unroute(`${GOOGLE_AUTHORIZATION_ENDPOINT}**`);
  await page.route(`${GOOGLE_AUTHORIZATION_ENDPOINT}**`, async (route) => {
    const request = new URL(route.request().url());

    const idToken = await signIdToken({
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

/**
 * Stand in for Microsoft's authorization endpoint, as {@link stubGoogleSignIn}
 * does for Google's. With `domainOwnerVerified`, the token says so in
 * `xms_edov`, the claim an app registration has to ask for; without it, the
 * token leaves the claim out.
 */
export const stubMicrosoftSignIn = async (
  page: Stubbed,
  account: MicrosoftAccount,
  { domainOwnerVerified }: { domainOwnerVerified: boolean }
): Promise<void> => {
  await page.unroute(`${MICROSOFT_AUTHORIZATION_ENDPOINT}**`);
  await page.route(`${MICROSOFT_AUTHORIZATION_ENDPOINT}**`, async (route) => {
    const request = new URL(route.request().url());

    const idToken = await signIdToken({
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

/** What a stubbed Apple sign-in answers with. */
export interface AppleSignInOptions extends Pick<
  IdTokenOverrides,
  "audience" | "nonce"
> {
  /**
   * Whether the reader has not signed in to the site with Apple before, which
   * is the only time Apple posts their name.
   */
  firstSignIn: boolean;
}

/**
 * Stand in for Apple's authorization endpoint, as {@link stubGoogleSignIn}
 * does for Google's. The answer leaves out the `code` the site also asks for:
 * the worker would exchange one with Apple itself.
 */
export const stubAppleSignIn = async (
  page: Stubbed,
  account: AppleAccount,
  { audience, firstSignIn, nonce }: AppleSignInOptions
): Promise<void> => {
  await page.unroute(`${APPLE_AUTHORIZATION_ENDPOINT}**`);
  await page.route(`${APPLE_AUTHORIZATION_ENDPOINT}**`, async (route) => {
    const request = new URL(route.request().url());

    const idToken = await signIdToken({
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
