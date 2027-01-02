import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import { applyScenarioSql } from "../src/db";
import { statusMessage } from "../src/forms";
import { SEED_TENANT_ID } from "../src/scenarios/auth";
import {
  STOREFRONT_PASSKEY_READER,
  STOREFRONT_PASSKEY_SCENARIO,
} from "../src/scenarios/storefront-passkey";
import { recordServerActions } from "../src/server-action";
import {
  currentSession,
  fillLoginForm,
  HOST_LOGIN_FAILED_MESSAGE,
  HOST_SESSION_COOKIE_NAME,
} from "../src/session";
import { storefrontUrl } from "../src/urls";
import {
  addVirtualAuthenticator,
  holdPasskeyAutofillUntilSubmit,
  withoutPasskeyAutofill,
} from "../src/webauthn";

/**
 * A reader signing in to the site with a passkey alone, from Chromium's
 * virtual authenticator.
 *
 * The reader registers one the way an API client does: signed in with their
 * password through the public API, from the site's own origin, which is the
 * one the passkey is bound to. That keeps this suite to the sign-in page, with
 * adding a passkey from Settings › Security left to
 * `storefront.passkey-settings.spec.ts`, and it leaves the page without a
 * session cookie, so the sign-in that follows is the passkey's alone. It does
 * so on a page that offers no passkey: on the sign-in page the autofill would
 * answer the moment the passkey exists, and sign the reader in behind the test.
 *
 * The sign-in page offers the passkey twice, from **Sign in with a passkey**
 * and in the email field's autofill, and the virtual authenticator answers the
 * autofill by itself once it holds a passkey. Each way in therefore has a
 * scenario of its own, and the button's runs in a browser without autofill.
 */

/** The fields of the `AuthService` requests a registration sends. */
interface AuthRequest {
  credentialJson?: string;
  email?: string;
  password?: string;
}

/** The parts of the `AuthService` answers a registration reads. */
interface LoginAnswer {
  accessToken: { token: string };
}

interface BeginPasskeyRegistrationAnswer {
  creationOptionsJson: string;
}

interface FinishPasskeyRegistrationAnswer {
  passkey?: { id: string };
}

const passkeyButton = (page: Page) =>
  page.getByRole("button", { name: "Sign in with a passkey" });

const registerPasskey = async (page: Page): Promise<void> => {
  await page.goto(storefrontUrl("/reset-password"));

  const registered = await page.evaluate(
    async ({ email, password, tenantId }) => {
      const call = async <Answer>(
        method: string,
        body: AuthRequest,
        token?: string
      ): Promise<Answer> => {
        const headers = new Headers({ "Content-Type": "application/json" });

        if (token) {
          headers.set("Authorization", `Bearer ${token}`);
        }

        const response = await fetch(`/rpc/publira.v1.AuthService/${method}`, {
          headers,
          body: JSON.stringify({ ...body, tenant: { tenantId } }),
          method: "POST",
        });

        if (!response.ok) {
          throw new Error(`${method}: ${response.status}`);
        }

        // SAFETY: each caller names as `Answer` the JSON the Connect handler
        // for `AuthService/${method}` returns.
        return (await response.json()) as Answer;
      };

      const login = await call<LoginAnswer>("Login", { email, password });
      const { token } = login.accessToken;

      const { creationOptionsJson } =
        await call<BeginPasskeyRegistrationAnswer>(
          "BeginPasskeyRegistration",
          { password },
          token
        );

      const credential = await navigator.credentials.create({
        publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(
          JSON.parse(creationOptionsJson)
        ),
      });

      const finished = await call<FinishPasskeyRegistrationAnswer>(
        "FinishPasskeyRegistration",
        { credentialJson: JSON.stringify(credential) },
        token
      );

      return finished.passkey !== undefined;
    },
    {
      email: STOREFRONT_PASSKEY_READER.email,
      password: STOREFRONT_PASSKEY_READER.password,
      tenantId: SEED_TENANT_ID,
    }
  );

  expect(registered).toBe(true);
};

test.describe.configure({ mode: "serial" });

test.beforeAll(() => {
  applyScenarioSql(STOREFRONT_PASSKEY_SCENARIO);
});

test.afterAll(() => {
  applyScenarioSql(STOREFRONT_PASSKEY_SCENARIO);
});

test.describe("web-storefront passkey sign-in", () => {
  test("a reader without a passkey for the site goes back to the form with a message", async ({
    page,
  }) => {
    await addVirtualAuthenticator(page);
    await page.goto(storefrontUrl("/login?returnTo=%2Fmy"));

    await passkeyButton(page).click();

    await expect(statusMessage(page)).toContainText(
      "Try again, or sign in with your email address and password."
    );
    await expect(page).toHaveURL(/\/login\?returnTo=/u);
    expect(
      await currentSession(page, HOST_SESSION_COOKIE_NAME)
    ).toBeUndefined();
    await expect(
      page.getByRole("button", { exact: true, name: "Sign in" })
    ).toBeEnabled();
  });

  test("a reader with a passkey signs in with the button and lands where they were going", async ({
    page,
  }) => {
    await withoutPasskeyAutofill(page);
    await addVirtualAuthenticator(page);
    await registerPasskey(page);
    expect(
      await currentSession(page, HOST_SESSION_COOKIE_NAME)
    ).toBeUndefined();

    await page.goto(storefrontUrl("/login?returnTo=%2Fmy"));
    await passkeyButton(page).click();

    await expect(page).toHaveURL(/\/my\/?$/u);
    await expect(
      page.getByRole("heading", { name: "Reading history" })
    ).toBeVisible();
    expect(await currentSession(page, HOST_SESSION_COOKIE_NAME)).toBeTruthy();
  });

  test("a reader with a passkey signs in from the email field's autofill and lands where they were going", async ({
    page,
  }) => {
    await addVirtualAuthenticator(page);
    // Checked while the authenticator holds no passkey, which leaves the
    // autofill unanswered and the page in place.
    await page.goto(storefrontUrl("/login"));
    await expect(page.getByLabel(/Email address/u)).toHaveAttribute(
      "autocomplete",
      "username webauthn"
    );
    await registerPasskey(page);
    expect(
      await currentSession(page, HOST_SESSION_COOKIE_NAME)
    ).toBeUndefined();

    // The virtual authenticator picks the passkey from the autofill itself,
    // standing in for the reader choosing it there.
    await page.goto(storefrontUrl("/login?returnTo=%2Fmy"));

    await expect(page).toHaveURL(/\/my\/?$/u);
    await expect(
      page.getByRole("heading", { name: "Reading history" })
    ).toBeVisible();
    expect(await currentSession(page, HOST_SESSION_COOKIE_NAME)).toBeTruthy();
  });

  // The Actions of a page run one after another, each posted to the address the
  // page has by then: an autofill request queued behind a sign-in would reach
  // the page the reader landed on, which has no such Action.
  test("a password submitted before the autofill is set up keeps it from starting until it is refused", async ({
    page,
  }) => {
    await holdPasskeyAutofillUntilSubmit(page);
    const actionIds = recordServerActions(page);

    await page.goto(storefrontUrl("/login?returnTo=%2Fmy"));
    await expect(passkeyButton(page)).toBeVisible();
    await fillLoginForm(page, {
      email: STOREFRONT_PASSKEY_READER.email,
      password: "wrong-password",
    });

    await expect(statusMessage(page)).toContainText(HOST_LOGIN_FAILED_MESSAGE);
    await expect.poll(() => actionIds).toHaveLength(2);
    const [signIn, offerPasskeys] = actionIds.splice(0);

    await page.goto(storefrontUrl("/login?returnTo=%2Fmy"));
    await expect(passkeyButton(page)).toBeVisible();
    await fillLoginForm(page, STOREFRONT_PASSKEY_READER);

    await expect(
      page.getByRole("heading", { name: "Reading history" })
    ).toBeVisible();
    expect(actionIds).toContain(signIn);
    expect(actionIds).not.toContain(offerPasskeys);
  });
});
