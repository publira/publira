import { generateKeyPairSync } from "node:crypto";

import type { Locator, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import { signInAsAdmin } from "../src/admin";
import { brandMarkForm, uploadPlaceholderMark } from "../src/brand-marks";
import { applyScenarioSql, querySql, quoteSqlLiteral } from "../src/db";
import { fillField } from "../src/forms";
import {
  SIGN_IN_PROVIDERS_ADMIN,
  SIGN_IN_PROVIDERS_SCENARIO,
  SIGN_IN_PROVIDERS_TENANT,
} from "../src/scenarios/sign-in-providers";
import {
  storefrontPath,
  WEB_ADMIN_SIGN_IN_PROVIDERS_BASE_URL,
  WEB_STOREFRONT_SIGN_IN_PROVIDERS_BASE_URL,
} from "../src/urls";

/**
 * A tenant administrator offering their readers Sign in with Apple, Google, and
 * Microsoft, and switching one of them off again, and the providers the tenant's public
 * API then names. A mark uploaded for one of them is drawn on that provider's
 * button on the site's sign-in screen.
 */

const SIGN_IN_PATH = "/integrations/sign-in";

const SAVED = "The sign-in providers were saved.";
const SUBMIT = "Save the sign-in providers";

const SERVICES_ID = "com.example.web";
const WEB_CLIENT_ID = "123456789012-abc123.apps.googleusercontent.com";
const MICROSOFT_CLIENT_ID = "11111111-2222-3333-4444-555555555555";
const MICROSOFT_CLIENT_SECRET = "e2e-microsoft-client-secret-value";

// Generated per run: a real P-256 key is what the server accepts, and one that
// never leaves this process is not a secret to commit.
const APPLE_KEY = generateKeyPairSync("ec", {
  namedCurve: "P-256",
  privateKeyEncoding: { format: "pem", type: "pkcs8" },
  publicKeyEncoding: { format: "pem", type: "spki" },
}).privateKey;

const tenantRow = `(
  SELECT id FROM tenants
  WHERE public_id = ${quoteSqlLiteral(SIGN_IN_PROVIDERS_TENANT.publicId)}
)`;

// Scalar subqueries, so a tenant with no row still answers `none`.
const storedApple = (): string =>
  querySql(`
    SELECT COALESCE((
      SELECT concat_ws(
        '|',
        enabled::text,
        COALESCE(services_id, '-'),
        COALESCE(team_id, '-'),
        COALESCE(key_id, '-'),
        COALESCE(left(private_key_encrypted, 4), '-')
      )
      FROM tenant_apple_sign_in_config
      WHERE tenant_id = ${tenantRow}
    ), 'none');
  `);

const storedGoogle = (): string =>
  querySql(`
    SELECT COALESCE((
      SELECT concat_ws(
        '|',
        enabled::text,
        COALESCE(web_client_id, '-'),
        COALESCE(ios_client_id, '-')
      )
      FROM tenant_google_sign_in_config
      WHERE tenant_id = ${tenantRow}
    ), 'none');
  `);

const storedMicrosoft = (): string =>
  querySql(`
    SELECT COALESCE((
      SELECT concat_ws(
        '|',
        enabled::text,
        COALESCE(client_id, '-'),
        COALESCE(left(client_secret_encrypted, 4), '-')
      )
      FROM tenant_microsoft_sign_in_config
      WHERE tenant_id = ${tenantRow}
    ), 'none');
  `);

interface OfferedProviders {
  appleSignIn?: { servicesId?: string };
  googleSignIn?: { webClientId?: string; iosClientId?: string };
  microsoftSignIn?: { clientId?: string };
}

/**
 * The public tenant read the site revalidates, asked for from the tenant's own
 * site so it goes through the same edge.
 */
const offeredProviders = async (page: Page): Promise<OfferedProviders> => {
  const tenantId = querySql(`SELECT ${tenantRow};`);

  const body = await page.evaluate(async (id) => {
    const response = await fetch("/rpc/publira.v1.TenantService/GetTenant", {
      body: JSON.stringify({ tenant: { tenantId: id } }),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    });

    // SAFETY: the JSON the Connect handler for TenantService.GetTenant
    // returns, which carries the offered providers at the top level.
    return (await response.json()) as OfferedProviders;
  }, tenantId);

  return {
    appleSignIn: body.appleSignIn,
    googleSignIn: body.googleSignIn,
    microsoftSignIn: body.microsoftSignIn,
  };
};

const openSignInSettings = async (page: Page): Promise<void> => {
  await page.goto(`${WEB_ADMIN_SIGN_IN_PROVIDERS_BASE_URL}${SIGN_IN_PATH}`);
  await expect(page.getByRole("button", { name: SUBMIT })).toBeVisible();
};

type ProviderLegend = "Apple" | "Google" | "Microsoft";

const provider = (page: Page, legend: ProviderLegend): Locator =>
  page.getByRole("group", { exact: true, name: legend });

/** The state a provider's chip names. */
const status = (
  page: Page,
  legend: ProviderLegend,
  label: "Not set" | "Off" | "Offered"
): Locator => provider(page, legend).getByText(label, { exact: true });

const toggle = (page: Page, legend: ProviderLegend): Locator =>
  page.getByRole("checkbox", { name: `Offer Sign in with ${legend}` });

const SITE_LOGIN_URL = `${WEB_STOREFRONT_SIGN_IN_PROVIDERS_BASE_URL}${storefrontPath("/login")}`;

interface SignInButtons {
  /** Whether the Apple button heads its label with a loaded image. */
  appleMarked: boolean;
  /** Whether the Google button heads its label with a loaded image. */
  googleMarked: boolean;
}

/**
 * What the site's sign-in screen draws on each provider's button.
 * `naturalWidth` is what tells a delivered image from one whose request failed.
 */
const signInButtons = async (page: Page): Promise<SignInButtons> => {
  await page.goto(SITE_LOGIN_URL);

  const marked = async (name: string): Promise<boolean> => {
    const button = page.getByRole("button", { exact: true, name });
    await expect(button).toBeVisible();

    return await button.evaluate((element) => {
      const image = element.firstElementChild;

      return (
        image instanceof HTMLImageElement &&
        image.complete &&
        image.naturalWidth > 0
      );
    });
  };

  return {
    appleMarked: await marked("Continue with Apple"),
    googleMarked: await marked("Continue with Google"),
  };
};

test.describe.configure({ mode: "serial" });

test.beforeAll(() => {
  applyScenarioSql(SIGN_IN_PROVIDERS_SCENARIO);
});

test.afterAll(() => {
  applyScenarioSql(SIGN_IN_PROVIDERS_SCENARIO);
});

test.describe("sign-in providers", () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(
      page,
      SIGN_IN_PROVIDERS_ADMIN,
      SIGN_IN_PATH,
      WEB_ADMIN_SIGN_IN_PROVIDERS_BASE_URL
    );
  });

  test("offers every provider and keeps the Apple key and the Microsoft secret write-only", async ({
    page,
    context,
  }) => {
    await openSignInSettings(page);
    await expect(status(page, "Apple", "Not set")).toBeVisible();
    await expect(status(page, "Google", "Not set")).toBeVisible();
    await expect(status(page, "Microsoft", "Not set")).toBeVisible();
    await expect(page.getByLabel("iOS bundle ID")).toHaveValue(
      SIGN_IN_PROVIDERS_TENANT.iosBundleIdentifier
    );

    await toggle(page, "Apple").click();
    await fillField(page.getByLabel("Services ID"), SERVICES_ID);
    await fillField(page.getByLabel("Team ID"), "abcde12345");
    await fillField(page.getByLabel("Key ID"), "2x9r4hxf34");
    await page.locator('input[name="apple_private_key_file"]').setInputFiles({
      buffer: Buffer.from(APPLE_KEY),
      mimeType: "application/octet-stream",
      name: "AuthKey_2X9R4HXF34.p8",
    });
    await toggle(page, "Google").click();
    await fillField(page.getByLabel("Web client ID"), WEB_CLIENT_ID);
    await toggle(page, "Microsoft").click();
    await fillField(
      page
        .getByRole("group", { exact: true, name: "Microsoft" })
        .getByLabel("Application (client) ID"),
      MICROSOFT_CLIENT_ID
    );
    await fillField(page.getByLabel("Client secret"), MICROSOFT_CLIENT_SECRET);
    await page.getByRole("button", { name: SUBMIT }).click();

    await expect(page.getByText(SAVED)).toBeVisible();
    await expect(status(page, "Apple", "Offered")).toBeVisible();
    await expect(status(page, "Google", "Offered")).toBeVisible();
    await expect(status(page, "Microsoft", "Offered")).toBeVisible();
    // App links names an iOS app alone on this tenant.
    await expect(
      page.getByText(
        `msauth.${SIGN_IN_PROVIDERS_TENANT.iosBundleIdentifier}://auth`
      )
    ).toBeVisible();
    await expect(page.getByText("msauth://")).toHaveCount(0);
    expect(storedApple()).toBe(
      `true|${SERVICES_ID}|ABCDE12345|2X9R4HXF34|enc:`
    );
    expect(storedGoogle()).toBe(`true|${WEB_CLIENT_ID}|-`);
    expect(storedMicrosoft()).toBe(`true|${MICROSOFT_CLIENT_ID}|enc:`);

    await page.reload();
    await expect(page.getByLabel("Team ID")).toHaveValue("ABCDE12345");
    await expect(page.getByLabel("Private key (.p8)")).not.toHaveValue("");
    expect(await page.content()).not.toContain("PRIVATE KEY");
    await expect(page.getByLabel("Client secret")).not.toHaveValue("");
    expect(await page.content()).not.toContain(MICROSOFT_CLIENT_SECRET);

    // The API revalidates the site's tenant read as the save lands, so the
    // site names every provider from here on.
    const site = await context.newPage();
    await site.goto(WEB_STOREFRONT_SIGN_IN_PROVIDERS_BASE_URL);
    await expect
      .poll(() => offeredProviders(site))
      .toStrictEqual({
        appleSignIn: { servicesId: SERVICES_ID },
        googleSignIn: { webClientId: WEB_CLIENT_ID },
        microsoftSignIn: { clientId: MICROSOFT_CLIENT_ID },
      });
  });

  test("draws an uploaded Google mark on the site's Google button alone", async ({
    page,
    context,
  }) => {
    const site = await context.newPage();
    expect(await signInButtons(site)).toStrictEqual({
      appleMarked: false,
      googleMarked: false,
    });

    await page.goto(`${WEB_ADMIN_SIGN_IN_PROVIDERS_BASE_URL}/branding`);
    await expect(brandMarkForm(page, "google_sign_in")).toBeVisible({
      timeout: 30_000,
    });
    await uploadPlaceholderMark(page, "google_sign_in");

    await expect
      .poll(() => signInButtons(site), {
        message: `${SITE_LOGIN_URL} never drew the uploaded Google mark`,
        timeout: 30_000,
      })
      .toStrictEqual({ appleMarked: false, googleMarked: true });
  });

  test("keeps what was typed when a value is refused", async ({ page }) => {
    await openSignInSettings(page);
    const before = storedGoogle();

    await fillField(page.getByLabel("iOS client ID"), "ios.example.com");
    await page.getByRole("button", { name: SUBMIT }).click();

    await expect(
      page.getByText(
        "Enter a client ID ending in .apps.googleusercontent.com, as the Google Cloud console shows it."
      )
    ).toBeVisible();
    await expect(page.getByLabel("iOS client ID")).toHaveValue(
      "ios.example.com"
    );
    expect(storedGoogle()).toBe(before);
  });

  test("withdraws a provider switched off and keeps what it had", async ({
    page,
    context,
  }) => {
    await openSignInSettings(page);

    await toggle(page, "Google").click();
    await page.getByRole("button", { name: SUBMIT }).click();

    await expect(page.getByText(SAVED)).toBeVisible();
    await expect(status(page, "Google", "Off")).toBeVisible();
    expect(storedGoogle()).toBe(`false|${WEB_CLIENT_ID}|-`);
    await expect(page.getByLabel("Web client ID")).toHaveValue(WEB_CLIENT_ID);

    const site = await context.newPage();
    await site.goto(WEB_STOREFRONT_SIGN_IN_PROVIDERS_BASE_URL);
    await expect
      .poll(() => offeredProviders(site))
      .toStrictEqual({
        appleSignIn: { servicesId: SERVICES_ID },
        googleSignIn: undefined,
        microsoftSignIn: { clientId: MICROSOFT_CLIENT_ID },
      });
  });

  test("records each save in the audit log", async ({ page }) => {
    await page.goto(
      `${WEB_ADMIN_SIGN_IN_PROVIDERS_BASE_URL}/audit-logs?action=tenant_sign_in_settings_updated`
    );

    // Newest first: the save that switched Google off.
    const latest = page.getByRole("row").nth(1);
    await expect(latest).toContainText("Sign-in providers updated");
    await expect(latest).toContainText(
      `Sign-in providers / ${SIGN_IN_PROVIDERS_TENANT.publicId}`
    );
    await expect(latest).toContainText("google.enabled=false");
  });
});
