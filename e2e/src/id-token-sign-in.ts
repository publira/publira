import type { BrowserContext, Page, Route } from "@playwright/test";

/**
 * Sign the ID token a provider would have issued, with the key of the stand-in
 * at `signer`, which the E2E stack's server trusts in place of the provider's.
 */
export const signIdToken = async <Claims>(
  signer: string,
  claims: Claims
): Promise<string> => {
  const response = await fetch(`${signer}/id-tokens`, {
    body: JSON.stringify(claims),
    method: "POST",
  });

  if (!response.ok) {
    throw new Error(`${signer} refused the claims: ${response.status}`);
  }

  return response.text();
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
  /** Replaces the nonce the site asked with, for a token of another request. */
  nonce?: string;
  /**
   * The base URL of the stand-in that signs the token in place of the
   * provider's own, for a token signed with another provider's key.
   */
  signer?: string;
}

/**
 * What a stub answers for: one page, or every page of a context, for a sign-in
 * that opens in a window of its own.
 */
export type Stubbed = BrowserContext | Page;

/**
 * Post `idToken`, and any `fields` the provider sends beside it, to the
 * callback the authorization `request` names.
 */
export const answerSignIn = (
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
