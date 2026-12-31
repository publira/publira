import { expect, test } from "@playwright/test";

import { signInAsAdmin, signInAsSeedAdmin, signOutAdmin } from "../src/admin";
import { applyScenarioSql } from "../src/db";
import { browserCookies, requestOnEdge } from "../src/edge-request";
import { statusMessage } from "../src/forms";
import {
  AUTH_E2E_SCENARIO,
  SCENARIO_AUTH_ADMIN,
  SCENARIO_AUTH_EDITOR,
  SEED_TENANT_ID,
} from "../src/scenarios/auth";
import {
  BOUNDARY_ADMIN,
  MULTI_TENANT_SCENARIO,
  OTHER_TENANT,
  SEED_TENANT,
} from "../src/scenarios/multi-tenant";
import { SEED_ADMIN, SEED_MEMBER } from "../src/scenarios/seed-users";
import {
  ADMIN_SESSION_COOKIE_NAME,
  bumpUserCredentialsVersion,
  currentSession,
  expectLoginPage,
  expectSameOriginPath,
  expectSessionRevokedFlash,
  fillLoginForm,
  LOGIN_FAILED_MESSAGE,
  plantExpiredAccessTokenCookie,
  plantExpiredSessionCookie,
  plantSessionCookie,
} from "../src/session";
import {
  adminUrl,
  WEB_ADMIN_BASE_URL,
  WEB_ADMIN_OTHER_TENANT_BASE_URL,
} from "../src/urls";

/**
 * Login / logout / session rejection for web-admin.
 *
 * GET /logout must stay a 404, so a forced-logout link cannot end a session.
 * Role denial uses a dedicated scenario editor, who can sign in to the console
 * but cannot edit tenant settings; the seed member is a reader and cannot sign
 * in at all. credentials_version bumps use a dedicated scenario admin so they
 * cannot invalidate `admin.publish-flow` / `admin.access-tickets` mid-run.
 */
test.describe("web-admin auth", () => {
  test("valid credentials return to the series list", async ({ page }) => {
    await signInAsSeedAdmin(page, "/series");

    await expect(page).toHaveURL(/\/series\/?$/u);
    await expect(
      page.getByRole("heading", { exact: true, name: "Series" }).first()
    ).toBeVisible();
    expect(await currentSession(page, ADMIN_SESSION_COOKIE_NAME)).toBeTruthy();
  });

  test("a wrong password neither signs in nor issues a cookie, and keeps the address entered", async ({
    page,
  }) => {
    await page.goto(adminUrl("/login?next=%2Fseries"));
    await fillLoginForm(page, {
      email: SEED_ADMIN.email,
      password: "wrong-password",
    });

    await expectLoginPage(page);
    await expect(statusMessage(page)).toContainText(LOGIN_FAILED_MESSAGE);
    await expect(page.getByLabel(/Email address/u)).toHaveValue(
      SEED_ADMIN.email
    );
    expect(
      await currentSession(page, ADMIN_SESSION_COOKIE_NAME)
    ).toBeUndefined();
  });

  test("a reader is refused like a wrong password", async ({ page }) => {
    await page.goto(adminUrl("/login?next=%2Fseries"));
    await fillLoginForm(page, SEED_MEMBER);

    await expectLoginPage(page);
    await expect(statusMessage(page)).toContainText(LOGIN_FAILED_MESSAGE);
    expect(
      await currentSession(page, ADMIN_SESSION_COOKIE_NAME)
    ).toBeUndefined();
  });

  test("an unauthenticated /series redirects to login with next and comes back after signing in", async ({
    page,
  }) => {
    await page.goto(adminUrl("/series"));

    await expect(page).toHaveURL(/\/login\?next=/u);
    await expect(page).toHaveURL(/next=%2Fseries/u);
    await fillLoginForm(page, SEED_ADMIN);

    await expect(page).toHaveURL(/\/series\/?$/u);
    await expect(
      page.getByRole("heading", { exact: true, name: "Series" }).first()
    ).toBeVisible();
  });

  // A browser drops a tab from a URL, so `/<TAB>/evil.example` resolves to
  // `//evil.example` just as the plain form does.
  for (const next of ["//evil.example", "/\t/evil.example"]) {
    test(`an external next (${JSON.stringify(next)}) is dropped and the dashboard is served`, async ({
      page,
    }) => {
      await page.goto(adminUrl(`/login?next=${encodeURIComponent(next)}`));
      await fillLoginForm(page, SEED_ADMIN);

      await expectSameOriginPath(page, WEB_ADMIN_BASE_URL, "/");
      await expect(
        page.getByRole("heading", { exact: true, name: "Dashboard" })
      ).toBeVisible();
    });
  }

  test("signing out clears the cookie and returns to login", async ({
    page,
  }) => {
    await signInAsSeedAdmin(page, "/series");
    expect(await currentSession(page, ADMIN_SESSION_COOKIE_NAME)).toBeTruthy();

    await signOutAdmin(page);

    await expectLoginPage(page);
    expect(
      await currentSession(page, ADMIN_SESSION_COOKIE_NAME)
    ).toBeUndefined();

    await page.goto(adminUrl("/series"));
    await expect(page).toHaveURL(/\/login\?next=/u);
  });

  test("a protected route without a cookie redirects to login", async ({
    page,
  }) => {
    await signInAsSeedAdmin(page, "/series");
    await page.context().clearCookies({ name: ADMIN_SESSION_COOKIE_NAME });

    await page.goto(adminUrl("/series"));
    await expectLoginPage(page);
    await expect(page).not.toHaveURL(/reason=session_revoked/u);
  });

  test("an expired cookie redirects to login without session_revoked", async ({
    page,
  }) => {
    await signInAsSeedAdmin(page, "/series");
    await plantExpiredSessionCookie(
      page,
      ADMIN_SESSION_COOKIE_NAME,
      WEB_ADMIN_BASE_URL,
      SEED_TENANT_ID
    );

    await page.goto(adminUrl("/series"));
    await expectLoginPage(page);
    await expect(page).not.toHaveURL(/reason=session_revoked/u);
    expect(
      await currentSession(page, ADMIN_SESSION_COOKIE_NAME)
    ).toBeUndefined();
  });

  test("an expired JWT shows the sign-in-again notice", async ({ page }) => {
    await signInAsSeedAdmin(page, "/");
    await plantExpiredAccessTokenCookie(
      page,
      ADMIN_SESSION_COOKIE_NAME,
      WEB_ADMIN_BASE_URL,
      {
        audience: "admin",
        role: "tenant_admin",
        subject: SEED_ADMIN.publicId,
        tenantId: SEED_TENANT_ID,
      }
    );

    await page.goto(adminUrl("/series"));
    await expectSessionRevokedFlash(page);
    expect(
      await currentSession(page, ADMIN_SESSION_COOKIE_NAME)
    ).toBeUndefined();
  });

  test("a credentials_version revocation shows the sign-in-again notice", async ({
    page,
  }) => {
    applyScenarioSql(AUTH_E2E_SCENARIO);
    await signInAsAdmin(page, SCENARIO_AUTH_ADMIN, "/");
    await expect(
      page.getByRole("heading", { exact: true, name: "Dashboard" })
    ).toBeVisible();

    bumpUserCredentialsVersion(SCENARIO_AUTH_ADMIN.publicId);

    // A route this session has not rendered yet, so `"use cache: private"`
    // cannot serve the pre-bump GetTenant / ListSeries result.
    await page.goto(adminUrl("/series"));
    await expectSessionRevokedFlash(page);
    expect(
      await currentSession(page, ADMIN_SESSION_COOKIE_NAME)
    ).toBeUndefined();
  });

  test("an editor can enter the console but not the administrator's integrations", async ({
    page,
  }) => {
    applyScenarioSql(AUTH_E2E_SCENARIO);
    await signInAsAdmin(page, SCENARIO_AUTH_EDITOR, "/integrations/email");

    // Every RPC behind these screens refuses an editor, so the console answers
    // them not found rather than showing settings that could only fail.
    await expect(page).toHaveURL(/\/integrations\/email/u);
    await expect(
      page.getByRole("heading", { name: "Page not found" })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { exact: true, name: "Email" })
    ).toHaveCount(0);

    await page.goto(adminUrl("/integrations/payment"));
    await expect(
      page.getByRole("heading", { name: "Page not found" })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { exact: true, name: "Payment methods" })
    ).toHaveCount(0);
  });
});

/**
 * The Boundary Tenant's admin carried to the seed tenant's console. Each case
 * first shows the credential opening the console it belongs to, so the
 * refusal that follows is the tenant boundary's rather than a broken account's.
 */
test.describe("web-admin auth across tenants", () => {
  test.beforeAll(() => {
    applyScenarioSql(MULTI_TENANT_SCENARIO);
  });

  test("another tenant's admin is refused like a wrong password", async ({
    page,
  }) => {
    await signInAsAdmin(
      page,
      BOUNDARY_ADMIN,
      "/series",
      WEB_ADMIN_OTHER_TENANT_BASE_URL
    );
    await expect(page).toHaveURL(/\/series\/?$/u);
    await page.context().clearCookies();

    await page.goto(adminUrl("/login?next=%2Fseries"));
    await fillLoginForm(page, BOUNDARY_ADMIN);

    await expectLoginPage(page);
    await expect(statusMessage(page)).toContainText(LOGIN_FAILED_MESSAGE);
    expect(
      await currentSession(page, ADMIN_SESSION_COOKIE_NAME)
    ).toBeUndefined();
  });

  test("another tenant's session sends a protected page to sign-in and shows none of this tenant's data", async ({
    page,
    request,
  }) => {
    const claims = {
      audience: "admin",
      role: "tenant_admin",
      subject: BOUNDARY_ADMIN.publicId,
      tenantId: OTHER_TENANT.id,
    } as const;

    await plantSessionCookie(
      page,
      ADMIN_SESSION_COOKIE_NAME,
      WEB_ADMIN_OTHER_TENANT_BASE_URL,
      claims
    );

    const ownUrl = adminUrl(
      `/series/${OTHER_TENANT.publishedSeries.publicId}`,
      WEB_ADMIN_OTHER_TENANT_BASE_URL
    );

    const own = await requestOnEdge(request, ownUrl, {
      headers: await browserCookies(page, ownUrl),
    });

    expect(await own.text()).toContain(OTHER_TENANT.publishedSeries.title);

    await plantSessionCookie(
      page,
      ADMIN_SESSION_COOKIE_NAME,
      WEB_ADMIN_BASE_URL,
      claims
    );
    const seedSeriesUrl = adminUrl(`/series/${SEED_TENANT.series.publicId}`);

    // The document the console answers, redirects unfollowed, so a title
    // streamed before a client-side redirect would still be caught.
    const answer = await requestOnEdge(request, seedSeriesUrl, {
      headers: await browserCookies(page, seedSeriesUrl),
      maxRedirects: 0,
    });

    expect(await answer.text()).not.toContain(SEED_TENANT.series.title);

    await page.goto(seedSeriesUrl);
    await expectLoginPage(page);
    await expect(page.getByText(SEED_TENANT.series.title)).toHaveCount(0);
  });
});

test.describe("admin GET /logout", () => {
  test("an authenticated GET is a 404 and keeps the session", async ({
    page,
  }) => {
    await signInAsSeedAdmin(page, "/series");

    const before = await currentSession(page, ADMIN_SESSION_COOKIE_NAME);
    expect(before).toBeTruthy();

    const response = await page.goto(adminUrl("/logout"));
    expect(response?.status()).toBe(404);
    expect((await response?.headerValue("set-cookie")) ?? "").not.toContain(
      ADMIN_SESSION_COOKIE_NAME
    );

    expect(await currentSession(page, ADMIN_SESSION_COOKIE_NAME)).toBe(before);

    await page.goto(adminUrl("/series"));
    await expect(
      page.getByRole("heading", { exact: true, name: "Series" }).first()
    ).toBeVisible();
  });

  test("an unauthenticated GET is a 404 and issues no cookie", async ({
    request,
  }) => {
    const response = await requestOnEdge(request, adminUrl("/logout"));
    expect(response.status()).toBe(404);
    expect(response.headers()["set-cookie"] ?? "").not.toContain(
      ADMIN_SESSION_COOKIE_NAME
    );
  });
});
