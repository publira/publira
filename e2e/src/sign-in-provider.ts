import type { Page } from "@playwright/test";

import { SIGN_IN_PROVIDER_BASE_URL } from "./urls";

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
export interface IdTokenClaims {
  aud: string | null;
  email: string;
  email_verified: boolean;
  iss: string;
  name: string;
  nonce: string | null;
  sub: string;
}

/**
 * Sign the ID token a provider would have issued, with the key the E2E stack's
 * server trusts in place of the provider's.
 */
export const signIdToken = async (claims: IdTokenClaims): Promise<string> => {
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
 * Stand in for Google's authorization endpoint: the reader is signed in as
 * `account` at once, and the answer is posted to the site's callback with an
 * ID token for the client and nonce the site asked with, vouching for the
 * account's address. `overrides` replaces any of those, for a token the API
 * must refuse.
 */
export const stubGoogleSignIn = async (
  page: Page,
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

    await route.fulfill({
      body: formPostPage(request.searchParams.get("redirect_uri") ?? "", {
        id_token: idToken,
        state: request.searchParams.get("state") ?? "",
      }),
      contentType: "text/html",
    });
  });
};
