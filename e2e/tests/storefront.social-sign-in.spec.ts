import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import { stubAppleSignIn } from "../src/apple-sign-in";
import type { AppleAccount, AppleSignInOptions } from "../src/apple-sign-in";
import { applyScenarioSql, querySql, quoteSqlLiteral } from "../src/db";
import { stubGoogleSignIn } from "../src/google-sign-in";
import type {
  GoogleAccount,
  GoogleSignInOverrides,
} from "../src/google-sign-in";
import { clearMessagesTo, tokenFromLink, waitForMessageTo } from "../src/mail";
import { stubMicrosoftSignIn } from "../src/microsoft-sign-in";
import type {
  MicrosoftAccount,
  MicrosoftSignInOptions,
} from "../src/microsoft-sign-in";
import {
  SOCIAL_SIGN_IN_CONSENT_TENANT,
  SOCIAL_SIGN_IN_MEMBER,
  SOCIAL_SIGN_IN_SCENARIO,
  SOCIAL_SIGN_IN_TENANT,
  SOCIAL_SIGN_IN_TERMS_PAGE,
} from "../src/scenarios/social-sign-in";
import {
  currentSession,
  expectLoginPage,
  HOST_SESSION_COOKIE_NAME,
} from "../src/session";
import {
  holdStorefrontHydration,
  openStorefrontUserMenu,
  signInAsMember,
  signOutStorefront,
} from "../src/storefront";
import {
  APPLE_SIGN_IN_BASE_URL,
  GOOGLE_SIGN_IN_BASE_URL,
  MICROSOFT_SIGN_IN_BASE_URL,
  storefrontPath,
  storefrontUrl,
  WEB_STOREFRONT_BASE_URL,
  WEB_STOREFRONT_SOCIAL_SIGN_IN_BASE_URL,
  WEB_STOREFRONT_SOCIAL_SIGN_IN_CONSENT_BASE_URL,
} from "../src/urls";

/**
 * Signing in to a tenant site with Apple, Google, and Microsoft.
 *
 * The providers are played by routes that answer their authorization endpoints
 * the way `response_mode=form_post` does, with an ID token the provider's
 * stand-in in the stack signs; everything after that is the site and the API as
 * deployed.
 */

const socialUrl = (pathname: string): string =>
  storefrontUrl(pathname, WEB_STOREFRONT_SOCIAL_SIGN_IN_BASE_URL);

const CONTINUE_WITH_GOOGLE = "Continue with Google";
const CONTINUE_WITH_APPLE = "Continue with Apple";
const CONTINUE_WITH_MICROSOFT = "Continue with Microsoft";

const NEWCOMER: GoogleAccount = {
  email: "social-newcomer@example.com",
  name: "Social Newcomer",
  subject: "google-social-newcomer",
};

const MEMBER_GOOGLE: GoogleAccount = {
  email: SOCIAL_SIGN_IN_MEMBER.email,
  name: "Member at Google",
  subject: "google-social-member",
};

/**
 * A Google account claiming the member's address without vouching for it,
 * which must not reach the member's account.
 */
const MEMBER_UNVERIFIED_GOOGLE: GoogleAccount = {
  email: SOCIAL_SIGN_IN_MEMBER.email,
  name: "Unverified Member",
  subject: "google-social-member-unverified",
};

/**
 * The member's Google account under another address than the member's, which
 * links only from the security settings.
 */
const MEMBER_ELSEWHERE_GOOGLE: GoogleAccount = {
  email: "social-member-elsewhere@example.com",
  name: "Member Elsewhere",
  subject: "google-social-member-elsewhere",
};

/** An account Google creates, which then moves to another address. */
const MOVER: GoogleAccount = {
  email: "social-mover@example.com",
  name: "Social Mover",
  subject: "google-social-mover",
};

const MOVER_NEW_EMAIL = "social-mover-moved@example.com";
const MOVER_PASSWORD = "moverpass1";

const CONSENT_NEWCOMER: GoogleAccount = {
  email: "social-consent-newcomer@example.com",
  name: "Consent Newcomer",
  subject: "google-social-consent-newcomer",
};

/** A Microsoft account whose directory verified the domain of its address. */
const MICROSOFT_NEWCOMER = {
  directoryId: "0b6e2c4d-3f58-4a1e-8c77-91d2a5e6f001",
  email: "social-microsoft-newcomer@example.com",
  name: "Microsoft Newcomer",
  objectId: "0b6e2c4d-3f58-4a1e-8c77-91d2a5e6f002",
} as const satisfies MicrosoftAccount;

/**
 * The member's own Microsoft account, whose token carries no address, so it
 * links only from the security settings.
 */
const MEMBER_MICROSOFT: MicrosoftAccount = {
  directoryId: "0b6e2c4d-3f58-4a1e-8c77-91d2a5e6f003",
  name: "Member at Microsoft",
  objectId: "0b6e2c4d-3f58-4a1e-8c77-91d2a5e6f004",
};

const APPLE_NEWCOMER: AppleAccount = {
  email: "social-apple-newcomer@example.com",
  firstName: "Apple",
  lastName: "Newcomer",
  subject: "000000.e2e0apple0newcomer.0000",
};

const APPLE_NEWCOMER_NAME = "Apple Newcomer";

const accountCount = (tenantPublicId: string, email: string): string =>
  querySql(`
    SELECT count(*)
    FROM users u
    JOIN tenants t ON t.id = u.tenant_id
    WHERE t.public_id = ${quoteSqlLiteral(tenantPublicId)} AND u.email = ${quoteSqlLiteral(email)};
  `);

const linkCount = (
  publicId: string,
  provider: "google" | "microsoft" = "google"
): string =>
  querySql(`
    SELECT count(*)
    FROM user_identities i
    JOIN users u ON u.id = i.user_id
    WHERE u.public_id = ${quoteSqlLiteral(publicId)} AND i.provider = ${quoteSqlLiteral(provider)};
  `);

const signInWithGoogle = async (
  page: Page,
  account: GoogleAccount,
  baseUrl: string = WEB_STOREFRONT_SOCIAL_SIGN_IN_BASE_URL,
  overrides: GoogleSignInOverrides = {}
): Promise<void> => {
  await stubGoogleSignIn(page, account, overrides);
  await page.goto(`${baseUrl}${storefrontPath("/login")}`);
  await page.getByRole("button", { name: CONTINUE_WITH_GOOGLE }).click();
};

const signInWithMicrosoft = async (
  page: Page,
  account: MicrosoftAccount,
  options: MicrosoftSignInOptions
): Promise<void> => {
  await stubMicrosoftSignIn(page, account, options);
  await page.goto(socialUrl("/login"));
  await page.getByRole("button", { name: CONTINUE_WITH_MICROSOFT }).click();
};

const signInWithApple = async (
  page: Page,
  account: AppleAccount,
  options: AppleSignInOptions
): Promise<void> => {
  await stubAppleSignIn(page, account, options);
  await page.goto(socialUrl("/login"));
  await page.getByRole("button", { name: CONTINUE_WITH_APPLE }).click();
};

/** The token of the `pathname` link mailed to `recipient`, opened on this tenant. */
const openMailedLink = async (
  page: Page,
  recipient: string,
  pathname: string
): Promise<void> => {
  const token = tokenFromLink(await waitForMessageTo(recipient), pathname);
  await page.goto(socialUrl(`${pathname}?token=${encodeURIComponent(token)}`));
};

/**
 * What the sign-in screen says of a token the API cannot verify: that the
 * sign-in failed, not that a session the reader never had has ended.
 */
const UNVERIFIABLE_TOKEN_MESSAGE = "Could not sign in. Please try again.";

/**
 * Back on the sign-in screen with `message`, and without a session: what a
 * refused token leaves the reader with.
 */
const expectSignInRefused = async (
  page: Page,
  message: string
): Promise<void> => {
  await page.waitForURL(
    (url) => url.pathname.endsWith("/login") && url.searchParams.has("notice")
  );
  await expectLoginPage(page);
  await expect(page.getByText(message)).toBeVisible();
  expect(await currentSession(page, HOST_SESSION_COOKIE_NAME)).toBeUndefined();
};

const expectSignedInAs = async (page: Page, name: string): Promise<void> => {
  await openStorefrontUserMenu(page);
  await expect(page.getByRole("menu")).toContainText(name);
  await page.keyboard.press("Escape");
};

test.describe("Sign in with a provider on the public site", () => {
  test.describe.configure({ mode: "serial" });

  test.beforeAll(() => {
    applyScenarioSql(SOCIAL_SIGN_IN_SCENARIO);
  });

  test("offers a button for each provider the tenant enabled, and none elsewhere", async ({
    page,
  }) => {
    await page.goto(socialUrl("/login"));
    await expect(
      page.getByRole("button", { name: CONTINUE_WITH_APPLE })
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: CONTINUE_WITH_GOOGLE })
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: CONTINUE_WITH_MICROSOFT })
    ).toBeVisible();

    await page.goto(socialUrl("/signup"));
    await expect(
      page.getByRole("button", { name: CONTINUE_WITH_GOOGLE })
    ).toBeVisible();

    await page.goto(`${WEB_STOREFRONT_BASE_URL}${storefrontPath("/login")}`);
    await expectLoginPage(page);
    await expect(
      page.getByRole("button", { name: CONTINUE_WITH_GOOGLE })
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: CONTINUE_WITH_APPLE })
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: CONTINUE_WITH_MICROSOFT })
    ).toHaveCount(0);
  });

  test("creates an account on the first sign-in and finds it again on the next", async ({
    page,
  }) => {
    await signInWithGoogle(page, NEWCOMER);
    await page.waitForURL(socialUrl("/"));
    await expectSignedInAs(page, NEWCOMER.name);

    await signOutStorefront(page);
    await signInWithGoogle(page, NEWCOMER);
    await page.waitForURL(socialUrl("/"));
    await expectSignedInAs(page, NEWCOMER.name);

    expect(accountCount(SOCIAL_SIGN_IN_TENANT, NEWCOMER.email)).toBe("1");
  });

  // The passkey control appears as the page hydrates. A button it moved would
  // no longer be under the pointer when the press ends, and the browser makes
  // no click of a press that ends elsewhere.
  test("starts the sign-in from a press the page hydrates under", async ({
    page,
  }) => {
    await stubGoogleSignIn(page, NEWCOMER);
    const hydrate = await holdStorefrontHydration(page);
    await page.goto(socialUrl("/login"), { waitUntil: "commit" });

    const passkey = page.getByRole("button", {
      name: "Sign in with a passkey",
    });

    await page.getByRole("button", { name: CONTINUE_WITH_GOOGLE }).hover();
    await expect(passkey).toHaveCount(0);

    await page.mouse.down();
    hydrate();
    await expect(passkey).toBeVisible();
    await page.mouse.up();

    await page.waitForURL(socialUrl("/"));
    await expectSignedInAs(page, NEWCOMER.name);
  });

  test("refuses an address Google does not vouch for, without linking the account holding it", async ({
    page,
  }) => {
    await signInWithGoogle(
      page,
      MEMBER_UNVERIFIED_GOOGLE,
      WEB_STOREFRONT_SOCIAL_SIGN_IN_BASE_URL,
      { emailVerified: false }
    );

    await expectSignInRefused(
      page,
      "This account cannot sign in here. Sign in with your email address instead."
    );
    expect(linkCount(SOCIAL_SIGN_IN_MEMBER.publicId)).toBe("0");
    expect(
      accountCount(SOCIAL_SIGN_IN_TENANT, MEMBER_UNVERIFIED_GOOGLE.email)
    ).toBe("1");
  });

  test("refuses a token issued to another client", async ({ page }) => {
    await signInWithGoogle(
      page,
      NEWCOMER,
      WEB_STOREFRONT_SOCIAL_SIGN_IN_BASE_URL,
      { audience: "another-client.apps.googleusercontent.com" }
    );

    await expectSignInRefused(page, UNVERIFIABLE_TOKEN_MESSAGE);
  });

  test("refuses a token carrying another sign-in's nonce", async ({ page }) => {
    await signInWithGoogle(
      page,
      NEWCOMER,
      WEB_STOREFRONT_SOCIAL_SIGN_IN_BASE_URL,
      { nonce: "a-nonce-this-browser-never-sent" }
    );

    await expectSignInRefused(page, UNVERIFIABLE_TOKEN_MESSAGE);
  });

  test("links the account holding the address, and unlinks it from the security settings", async ({
    page,
  }) => {
    await signInWithGoogle(page, MEMBER_GOOGLE);
    await page.waitForURL(socialUrl("/"));
    await expectSignedInAs(page, SOCIAL_SIGN_IN_MEMBER.name);
    expect(accountCount(SOCIAL_SIGN_IN_TENANT, MEMBER_GOOGLE.email)).toBe("1");

    await page.goto(socialUrl("/settings/security"));
    const linked = page.getByRole("region", { name: "Linked accounts" });
    await expect(linked).toContainText("Google");
    await expect(linked).toContainText(SOCIAL_SIGN_IN_MEMBER.email);

    await linked.getByRole("button", { name: "Unlink Google" }).click();
    const dialog = page.getByRole("dialog", { name: "Unlink Google?" });
    await dialog
      .getByLabel("Current password")
      .fill(SOCIAL_SIGN_IN_MEMBER.password);
    await dialog.getByRole("button", { name: "Unlink" }).click();
    await expect(page.getByText("The account was unlinked.")).toBeVisible();
    await expect(
      page
        .getByRole("region", { name: "Linked accounts" })
        .getByRole("button", { name: "Link Google" })
    ).toBeVisible();
    expect(linkCount(SOCIAL_SIGN_IN_MEMBER.publicId)).toBe("0");
  });

  test("refuses to link a Google account another reader signs in with", async ({
    page,
  }) => {
    await signInAsMember(
      page,
      SOCIAL_SIGN_IN_MEMBER,
      "/settings/security",
      WEB_STOREFRONT_SOCIAL_SIGN_IN_BASE_URL
    );
    await stubGoogleSignIn(page, NEWCOMER);
    await page
      .getByRole("region", { name: "Linked accounts" })
      .getByRole("button", { name: "Link Google" })
      .click();

    await page.waitForURL(
      (url) =>
        url.pathname.endsWith("/settings/security") &&
        url.searchParams.get("notice") === "linked_account_link_another_account"
    );
    await expect(
      page.getByText(
        "This Google account is already linked to another account on this site. Unlink it from that account first."
      )
    ).toBeVisible();
    await expectSignedInAs(page, SOCIAL_SIGN_IN_MEMBER.name);
    expect(linkCount(SOCIAL_SIGN_IN_MEMBER.publicId)).toBe("0");
  });

  test("links a Google account under another address, which then signs in to the same account", async ({
    page,
  }) => {
    await signInAsMember(
      page,
      SOCIAL_SIGN_IN_MEMBER,
      "/settings/security",
      WEB_STOREFRONT_SOCIAL_SIGN_IN_BASE_URL
    );
    await stubGoogleSignIn(page, MEMBER_ELSEWHERE_GOOGLE);
    await page
      .getByRole("region", { name: "Linked accounts" })
      .getByRole("button", { name: "Link Google" })
      .click();

    await page.waitForURL(
      (url) =>
        url.pathname.endsWith("/settings/security") &&
        url.searchParams.get("notice") === "linked_account_linked"
    );
    await expect(
      page.getByText(
        "Your Google account was linked. You can now sign in with it."
      )
    ).toBeVisible();
    const linked = page.getByRole("region", { name: "Linked accounts" });
    await expect(linked).toContainText(MEMBER_ELSEWHERE_GOOGLE.email);
    await expect(
      linked.getByRole("button", { name: "Unlink Google" })
    ).toBeEnabled();
    expect(linkCount(SOCIAL_SIGN_IN_MEMBER.publicId)).toBe("1");

    await signOutStorefront(page);
    await signInWithGoogle(page, MEMBER_ELSEWHERE_GOOGLE);
    await page.waitForURL(socialUrl("/"));
    await expectSignedInAs(page, SOCIAL_SIGN_IN_MEMBER.name);
    expect(
      accountCount(SOCIAL_SIGN_IN_TENANT, MEMBER_ELSEWHERE_GOOGLE.email)
    ).toBe("0");
  });

  test("keeps the only way into an account without a password", async ({
    page,
  }) => {
    await signInWithGoogle(page, NEWCOMER);
    await page.waitForURL(socialUrl("/"));

    await page.goto(socialUrl("/settings/security"));
    const linked = page.getByRole("region", { name: "Linked accounts" });
    await expect(
      linked.getByRole("button", { name: "Unlink Google" })
    ).toBeDisabled();
    await expect(linked).toContainText(
      "Your account has no password or passkey, so the last linked account stays linked."
    );
  });

  test("moves an account without a password to another address, and sets its first password", async ({
    page,
  }) => {
    await Promise.all([
      clearMessagesTo(MOVER.email),
      clearMessagesTo(MOVER_NEW_EMAIL),
    ]);
    await signInWithGoogle(page, MOVER);
    await page.waitForURL(socialUrl("/"));

    await page.goto(socialUrl("/settings/security"));

    const emailChange = page.getByRole("region", {
      name: "Change email address",
    });

    await expect(emailChange.getByLabel("Current password")).toHaveCount(0);
    await emailChange.getByLabel("Current email address").fill(MOVER.email);
    await emailChange.getByLabel("New email address").fill(MOVER_NEW_EMAIL);
    await emailChange
      .getByRole("button", { name: "Confirm with Google" })
      .click();
    await page.waitForURL(
      (url) =>
        url.pathname.endsWith("/settings/security") &&
        url.searchParams.get("notice") === "email_change_requested"
    );

    // Each link only offers the confirmation; its button is what spends it.
    await openMailedLink(page, MOVER.email, "/confirm-email");
    await page.getByRole("button", { name: "Confirm the change" }).click();
    await page.waitForURL((url) => url.searchParams.has("status"));
    await openMailedLink(page, MOVER_NEW_EMAIL, "/confirm-email");
    await page.getByRole("button", { name: "Confirm the change" }).click();
    await expect(
      page.getByText("Your email address has been changed.")
    ).toBeVisible();
    expect(accountCount(SOCIAL_SIGN_IN_TENANT, MOVER_NEW_EMAIL)).toBe("1");

    // The confirmation the new address was sent is spent, so the next message
    // there is the reset link.
    await clearMessagesTo(MOVER_NEW_EMAIL);
    await page.goto(socialUrl("/settings/security"));
    await page
      .getByRole("region", { name: "Set a password" })
      .getByRole("link", { name: "Request a password reset email" })
      .click();
    await page.waitForURL((url) => url.pathname.endsWith("/reset-password"));
    // The link is a client-side navigation, which keeps the settings screen and
    // its two address fields on the page until the next one renders.
    await page
      .getByRole("textbox", { name: /^Email address/u })
      .fill(MOVER_NEW_EMAIL);
    await page.getByRole("button", { name: "Send reset email" }).click();
    await page.waitForURL(/\/reset-password\/requested\/?$/u);

    await openMailedLink(page, MOVER_NEW_EMAIL, "/confirm-password");
    await page.getByLabel(/^New password\s*\*?$/u).fill(MOVER_PASSWORD);
    await page.getByLabel(/^Confirm new password\s*\*?$/u).fill(MOVER_PASSWORD);
    await page.getByRole("button", { name: "Reset password" }).click();
    await expect(
      page.getByText(
        "Your password has been reset. Sign in with your new password."
      )
    ).toBeVisible();

    await signInAsMember(
      page,
      { email: MOVER_NEW_EMAIL, password: MOVER_PASSWORD },
      "/settings/security",
      WEB_STOREFRONT_SOCIAL_SIGN_IN_BASE_URL
    );
    await expect(
      page.getByRole("region", { name: "Change password" })
    ).toBeVisible();
    await expect(
      page
        .getByRole("region", { name: "Change email address" })
        .getByLabel("Current password")
    ).toBeVisible();
  });

  test("keeps the reader signed in when the API cannot verify the fresh sign-in", async ({
    page,
  }) => {
    await signInWithGoogle(page, NEWCOMER);
    await page.waitForURL(socialUrl("/"));
    await stubGoogleSignIn(page, NEWCOMER, {
      audience: "another-client.apps.googleusercontent.com",
    });

    await page.goto(socialUrl("/settings"));
    await page.getByRole("button", { name: "Delete account" }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Confirm with Google" })
      .click();

    await page.waitForURL((url) => url.pathname.endsWith("/settings"));
    await expect(
      page.getByText(
        "Could not delete your account. Please check what you entered."
      )
    ).toBeVisible();
    await expectSignedInAs(page, NEWCOMER.name);
    expect(accountCount(SOCIAL_SIGN_IN_TENANT, NEWCOMER.email)).toBe("1");
  });

  test("deletes an account without a password once the reader signs in again", async ({
    page,
  }) => {
    await signInWithGoogle(page, NEWCOMER);
    await page.waitForURL(socialUrl("/"));

    await page.goto(socialUrl("/settings"));
    await page.getByRole("button", { name: "Delete account" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByLabel("Current password")).toHaveCount(0);
    await dialog.getByRole("button", { name: "Confirm with Google" }).click();

    await page.waitForURL((url) => url.pathname.endsWith("/login"));
    expect(accountCount(SOCIAL_SIGN_IN_TENANT, NEWCOMER.email)).toBe("0");
  });

  test("refuses a first Microsoft sign-in whose address no domain owner is verified for", async ({
    page,
  }) => {
    await signInWithMicrosoft(page, MICROSOFT_NEWCOMER, {
      domainOwnerVerified: false,
    });

    await expectSignInRefused(
      page,
      "This account cannot sign in here. Sign in with your email address instead."
    );
    expect(accountCount(SOCIAL_SIGN_IN_TENANT, MICROSOFT_NEWCOMER.email)).toBe(
      "0"
    );
  });

  test("creates an account on the first Microsoft sign-in, and deletes it after another", async ({
    page,
  }) => {
    await signInWithMicrosoft(page, MICROSOFT_NEWCOMER, {
      domainOwnerVerified: true,
    });
    await page.waitForURL(socialUrl("/"));
    await expectSignedInAs(page, MICROSOFT_NEWCOMER.name);
    expect(accountCount(SOCIAL_SIGN_IN_TENANT, MICROSOFT_NEWCOMER.email)).toBe(
      "1"
    );

    await page.goto(socialUrl("/settings"));
    await page.getByRole("button", { name: "Delete account" }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Confirm with Microsoft" })
      .click();

    await page.waitForURL((url) => url.pathname.endsWith("/login"));
    expect(accountCount(SOCIAL_SIGN_IN_TENANT, MICROSOFT_NEWCOMER.email)).toBe(
      "0"
    );
  });

  test("links a Microsoft account without an address, which then signs in to the same account", async ({
    page,
  }) => {
    await signInAsMember(
      page,
      SOCIAL_SIGN_IN_MEMBER,
      "/settings/security",
      WEB_STOREFRONT_SOCIAL_SIGN_IN_BASE_URL
    );
    await stubMicrosoftSignIn(page, MEMBER_MICROSOFT, {
      domainOwnerVerified: false,
    });
    const linked = page.getByRole("region", { name: "Linked accounts" });
    await linked.getByRole("button", { name: "Link Microsoft" }).click();
    await page.waitForURL(
      (url) =>
        url.pathname.endsWith("/settings/security") &&
        url.searchParams.get("notice") === "linked_account_linked"
    );
    await expect(
      linked.getByRole("button", { name: "Unlink Microsoft" })
    ).toBeEnabled();
    expect(linkCount(SOCIAL_SIGN_IN_MEMBER.publicId, "microsoft")).toBe("1");

    await signOutStorefront(page);
    await signInWithMicrosoft(page, MEMBER_MICROSOFT, {
      domainOwnerVerified: false,
    });
    await page.waitForURL(socialUrl("/"));
    await expectSignedInAs(page, SOCIAL_SIGN_IN_MEMBER.name);
  });

  test("refuses an Apple token issued to another client", async ({ page }) => {
    await signInWithApple(page, APPLE_NEWCOMER, {
      audience: "com.example.another.web",
      firstSignIn: true,
    });

    await expectSignInRefused(page, UNVERIFIABLE_TOKEN_MESSAGE);
    expect(accountCount(SOCIAL_SIGN_IN_TENANT, APPLE_NEWCOMER.email)).toBe("0");
  });

  test("refuses an Apple token carrying another sign-in's nonce", async ({
    page,
  }) => {
    await signInWithApple(page, APPLE_NEWCOMER, {
      firstSignIn: true,
      nonce: "a-nonce-this-browser-never-sent",
    });

    await expectSignInRefused(page, UNVERIFIABLE_TOKEN_MESSAGE);
    expect(accountCount(SOCIAL_SIGN_IN_TENANT, APPLE_NEWCOMER.email)).toBe("0");
  });

  // The three tokens are the provider's own but for the key, which is another
  // provider's that the server trusts too, for that provider's tokens alone.
  test("refuses a token of each provider signed with another provider's key", async ({
    page,
  }) => {
    await signInWithApple(page, APPLE_NEWCOMER, {
      firstSignIn: true,
      signer: GOOGLE_SIGN_IN_BASE_URL,
    });
    await expectSignInRefused(page, UNVERIFIABLE_TOKEN_MESSAGE);

    await signInWithGoogle(page, NEWCOMER, undefined, {
      signer: MICROSOFT_SIGN_IN_BASE_URL,
    });
    await expectSignInRefused(page, UNVERIFIABLE_TOKEN_MESSAGE);

    await signInWithMicrosoft(page, MICROSOFT_NEWCOMER, {
      domainOwnerVerified: true,
      signer: APPLE_SIGN_IN_BASE_URL,
    });
    await expectSignInRefused(page, UNVERIFIABLE_TOKEN_MESSAGE);

    for (const { email } of [APPLE_NEWCOMER, NEWCOMER, MICROSOFT_NEWCOMER]) {
      expect(accountCount(SOCIAL_SIGN_IN_TENANT, email)).toBe("0");
    }
  });

  test("names the account after the reader on the first Apple sign-in, and finds it again without the name", async ({
    page,
  }) => {
    await signInWithApple(page, APPLE_NEWCOMER, { firstSignIn: true });
    await page.waitForURL(socialUrl("/"));
    await expectSignedInAs(page, APPLE_NEWCOMER_NAME);

    await signOutStorefront(page);
    await signInWithApple(page, APPLE_NEWCOMER, { firstSignIn: false });
    await page.waitForURL(socialUrl("/"));
    await expectSignedInAs(page, APPLE_NEWCOMER_NAME);

    expect(accountCount(SOCIAL_SIGN_IN_TENANT, APPLE_NEWCOMER.email)).toBe("1");
  });

  test("asks for consent to the tenant's terms before creating the account", async ({
    page,
  }) => {
    await signInWithGoogle(
      page,
      CONSENT_NEWCOMER,
      WEB_STOREFRONT_SOCIAL_SIGN_IN_CONSENT_BASE_URL
    );
    await page.waitForURL((url) => url.pathname.endsWith("/signup/continue"));
    expect(
      accountCount(SOCIAL_SIGN_IN_CONSENT_TENANT, CONSENT_NEWCOMER.email)
    ).toBe("0");

    await expect(
      page.getByRole("link", { name: SOCIAL_SIGN_IN_TERMS_PAGE.title })
    ).toBeVisible();
    await page
      .getByRole("checkbox", {
        name: "I have read and agree to the following.",
      })
      .check();
    await page.getByRole("button", { name: "Create account" }).click();

    await page.waitForURL(
      `${WEB_STOREFRONT_SOCIAL_SIGN_IN_CONSENT_BASE_URL}${storefrontPath("/")}`
    );
    await expectSignedInAs(page, CONSENT_NEWCOMER.name);
    expect(
      querySql(`
        SELECT c.page_version_id
        FROM user_page_consents c
        JOIN users u ON u.id = c.user_id
        JOIN tenants t ON t.id = u.tenant_id
        WHERE t.public_id = ${quoteSqlLiteral(SOCIAL_SIGN_IN_CONSENT_TENANT)}
          AND u.email = ${quoteSqlLiteral(CONSENT_NEWCOMER.email)};
      `)
    ).toBe(SOCIAL_SIGN_IN_TERMS_PAGE.versionId);
  });
});
