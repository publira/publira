import { expect, test } from "@playwright/test";

import { applyScenarioSql } from "../src/db";
import { browserCookies, requestOnEdge } from "../src/edge-request";
import { statusMessage } from "../src/forms";
import {
  AUTH_E2E_SCENARIO,
  SCENARIO_AUTH_MEMBER,
  SEED_TENANT_ID,
} from "../src/scenarios/auth";
import {
  BOUNDARY_READER,
  MULTI_TENANT_SCENARIO,
  OTHER_TENANT,
  SEED_TENANT,
} from "../src/scenarios/multi-tenant";
import { SEED_MEMBER } from "../src/scenarios/seed-users";
import {
  bumpUserCredentialsVersion,
  currentSession,
  expectLoginPage,
  expectSameOriginPath,
  expectSessionRevokedFlash,
  fillLoginForm,
  HOST_LOGIN_FAILED_MESSAGE,
  HOST_SESSION_COOKIE_NAME,
  plantExpiredAccessTokenCookie,
  plantExpiredSessionCookie,
  plantSessionCookie,
} from "../src/session";
import {
  holdStorefrontHydration,
  signInAsMember,
  signInAsSeedMember,
  signOutStorefront,
} from "../src/storefront";
import {
  storefrontPath,
  storefrontUrl,
  WEB_STOREFRONT_BASE_URL,
  WEB_STOREFRONT_OTHER_TENANT_BASE_URL,
} from "../src/urls";

/**
 * Login / logout / member-guard / session rejection for web-storefront.
 *
 * Catalog stays public, and so is `/announcements` — an announcement is the
 * tenant's word to everyone who opens the site. `/my`, `/notifications`, and
 * `/settings` are the member gate. GET /logout is a published-page slug, not a
 * logout, so it must leave the session alone. credentials_version bumps use a
 * dedicated member so they cannot invalidate `announcements.pagination` /
 * `storefront.episode-access` mid-run.
 */
test.describe("web-storefront auth", () => {
  test("valid credentials return to My Page", async ({ page }) => {
    await signInAsSeedMember(page, "/my");

    await expect(page).toHaveURL(/\/my\/?$/u);
    await expect(
      page.getByRole("heading", { name: "Reading history" })
    ).toBeVisible();
    expect(await currentSession(page, HOST_SESSION_COOKIE_NAME)).toBeTruthy();
  });

  // The passkey control appears as the page hydrates, and must not move the
  // button out from under a press that is under way.
  test("a press the page hydrates under signs in", async ({ page }) => {
    const hydrate = await holdStorefrontHydration(page);
    await page.goto(storefrontUrl("/login"), { waitUntil: "commit" });
    await page.getByLabel(/Email address/u).fill(SEED_MEMBER.email);
    await page.getByLabel(/Password/u).fill(SEED_MEMBER.password);

    const passkey = page.getByRole("button", {
      name: "Sign in with a passkey",
    });

    await page.getByRole("button", { exact: true, name: "Sign in" }).hover();
    await expect(passkey).toHaveCount(0);

    await page.mouse.down();
    hydrate();
    await expect(passkey).toBeVisible();
    await page.mouse.up();

    await page.waitForURL(storefrontUrl("/"));
    expect(await currentSession(page, HOST_SESSION_COOKIE_NAME)).toBeDefined();
  });

  test("a wrong password neither signs in nor issues a cookie", async ({
    page,
  }) => {
    await page.goto(storefrontUrl("/login?returnTo=%2Fmy"));
    await fillLoginForm(page, {
      email: SEED_MEMBER.email,
      password: "wrong-password",
    });

    await expectLoginPage(page);
    await expect(statusMessage(page)).toContainText(HOST_LOGIN_FAILED_MESSAGE);
    expect(
      await currentSession(page, HOST_SESSION_COOKIE_NAME)
    ).toBeUndefined();
  });

  test("an unauthenticated member page redirects to login with returnTo and comes back after signing in", async ({
    page,
  }) => {
    await page.goto(storefrontUrl("/notifications"));

    await expect(page).toHaveURL(/\/login\?returnTo=/u);
    await expect(page).toHaveURL(/returnTo=%2Fnotifications/u);
    await fillLoginForm(page, SEED_MEMBER);

    await expect(page).toHaveURL(/\/notifications\/?$/u);
    await expect(
      page.getByRole("heading", {
        exact: true,
        level: 1,
        name: "Notifications",
      })
    ).toBeVisible();
  });

  test("the catalog top is readable without signing in", async ({ page }) => {
    await page.goto(storefrontUrl("/"));

    await expect(page).not.toHaveURL(/\/login/u);
    await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
    expect(
      await currentSession(page, HOST_SESSION_COOKIE_NAME)
    ).toBeUndefined();
  });

  test("an external returnTo is dropped and the site top is served", async ({
    page,
  }) => {
    await page.goto(
      storefrontUrl(`/login?returnTo=${encodeURIComponent("//evil.example")}`)
    );
    await fillLoginForm(page, SEED_MEMBER);

    await expectSameOriginPath(
      page,
      WEB_STOREFRONT_BASE_URL,
      storefrontPath("/")
    );
  });

  test("opening /login while signed in redirects to My Page", async ({
    page,
  }) => {
    await signInAsSeedMember(page, "/my");
    await page.goto(storefrontUrl("/login?returnTo=%2Fnotifications"));

    await expect(page).toHaveURL(/\/my\/?$/u);
  });

  test("signing out clears the cookie and returns to login", async ({
    page,
  }) => {
    await signInAsSeedMember(page, "/my");
    expect(await currentSession(page, HOST_SESSION_COOKIE_NAME)).toBeTruthy();

    await signOutStorefront(page);

    await expectLoginPage(page);
    expect(
      await currentSession(page, HOST_SESSION_COOKIE_NAME)
    ).toBeUndefined();

    await page.goto(storefrontUrl("/notifications"));
    await expect(page).toHaveURL(/\/login\?returnTo=/u);
  });

  test("a member page without a cookie redirects to login", async ({
    page,
  }) => {
    await signInAsSeedMember(page, "/my");
    await page.context().clearCookies({ name: HOST_SESSION_COOKIE_NAME });

    await page.goto(storefrontUrl("/my"));
    await expectLoginPage(page);
    await expect(page).not.toHaveURL(/reason=session_revoked/u);
  });

  test("an expired cookie redirects to login without session_revoked", async ({
    page,
  }) => {
    await signInAsSeedMember(page, "/my");
    await plantExpiredSessionCookie(
      page,
      HOST_SESSION_COOKIE_NAME,
      WEB_STOREFRONT_BASE_URL,
      SEED_TENANT_ID
    );

    await page.goto(storefrontUrl("/my"));
    await expectLoginPage(page);
    await expect(page).not.toHaveURL(/reason=session_revoked/u);
    expect(
      await currentSession(page, HOST_SESSION_COOKIE_NAME)
    ).toBeUndefined();
  });

  // `/settings` reaches login through `withPublicSessionReauth` around GetMe;
  // `/notifications` reaches it through the `requiresSignIn` its cached list
  // read returns.
  for (const pathname of ["/settings", "/notifications"]) {
    test(`an expired JWT on ${pathname} shows the sign-in-again notice`, async ({
      page,
    }) => {
      await signInAsSeedMember(page, "/my");
      await plantExpiredAccessTokenCookie(
        page,
        HOST_SESSION_COOKIE_NAME,
        WEB_STOREFRONT_BASE_URL,
        {
          audience: "public",
          subject: SEED_MEMBER.publicId,
          tenantId: SEED_TENANT_ID,
        }
      );

      await page.goto(storefrontUrl(pathname));
      await expectSessionRevokedFlash(page);
      expect(
        await currentSession(page, HOST_SESSION_COOKIE_NAME)
      ).toBeUndefined();
    });

    test(`a credentials_version revocation on ${pathname} shows the sign-in-again notice`, async ({
      page,
    }) => {
      applyScenarioSql(AUTH_E2E_SCENARIO);
      await signInAsMember(page, SCENARIO_AUTH_MEMBER, "/my");
      await expect(
        page.getByRole("heading", { name: "Reading history" })
      ).toBeVisible();

      bumpUserCredentialsVersion(SCENARIO_AUTH_MEMBER.publicId);

      await page.goto(storefrontUrl(pathname));
      await expectSessionRevokedFlash(page);
      expect(
        await currentSession(page, HOST_SESSION_COOKIE_NAME)
      ).toBeUndefined();
    });
  }

  test("GET /logout keeps the session instead of signing out", async ({
    page,
  }) => {
    await signInAsSeedMember(page, "/my");

    const before = await currentSession(page, HOST_SESSION_COOKIE_NAME);
    expect(before).toBeTruthy();

    const response = await page.request.get(storefrontUrl("/logout"));
    expect(response.headers()["set-cookie"] ?? "").not.toContain(
      HOST_SESSION_COOKIE_NAME
    );
    expect(await currentSession(page, HOST_SESSION_COOKIE_NAME)).toBe(before);

    await page.goto(storefrontUrl("/my"));
    await expect(
      page.getByRole("heading", { name: "Reading history" })
    ).toBeVisible();
  });
});

/**
 * The Boundary Tenant's reader carried to the seed tenant's site. Each case
 * first shows the credential opening the site it belongs to, so the refusal
 * that follows is the tenant boundary's rather than a broken account's.
 */
test.describe("web-storefront auth across tenants", () => {
  test.beforeAll(() => {
    applyScenarioSql(MULTI_TENANT_SCENARIO);
  });

  test("another tenant's reader is refused like a wrong password", async ({
    page,
  }) => {
    await signInAsMember(
      page,
      BOUNDARY_READER,
      "/my",
      WEB_STOREFRONT_OTHER_TENANT_BASE_URL
    );
    await expect(page).toHaveURL(/\/my\/?$/u);
    await page.context().clearCookies();

    await page.goto(storefrontUrl("/login?returnTo=%2Fmy"));
    await fillLoginForm(page, BOUNDARY_READER);

    await expectLoginPage(page);
    await expect(statusMessage(page)).toContainText(HOST_LOGIN_FAILED_MESSAGE);
    expect(
      await currentSession(page, HOST_SESSION_COOKIE_NAME)
    ).toBeUndefined();
  });

  test("another tenant's session sends a member page to sign-in and shows none of the reader's data", async ({
    page,
    request,
  }) => {
    const claims = {
      audience: "public",
      subject: BOUNDARY_READER.publicId,
      tenantId: OTHER_TENANT.id,
    } as const;

    // `/settings` fills its form with the signed-in reader's name.
    await plantSessionCookie(
      page,
      HOST_SESSION_COOKIE_NAME,
      WEB_STOREFRONT_OTHER_TENANT_BASE_URL,
      claims
    );

    const ownUrl = storefrontUrl(
      "/settings",
      WEB_STOREFRONT_OTHER_TENANT_BASE_URL
    );

    const own = await requestOnEdge(request, ownUrl, {
      headers: await browserCookies(page, ownUrl),
    });

    expect(await own.text()).toContain(BOUNDARY_READER.name);

    await plantSessionCookie(
      page,
      HOST_SESSION_COOKIE_NAME,
      WEB_STOREFRONT_BASE_URL,
      claims
    );

    // The document the site answers, redirects unfollowed, so a name streamed
    // before a client-side redirect would still be caught.
    const answer = await page.request.get(storefrontUrl("/settings"), {
      maxRedirects: 0,
    });

    expect(await answer.text()).not.toContain(BOUNDARY_READER.name);

    await page.goto(storefrontUrl("/settings"));
    await expectLoginPage(page);
    await expect(page.getByText(BOUNDARY_READER.name)).toHaveCount(0);
  });
});

/**
 * The `<title>` is read from the HTML the server sends rather than from the
 * page, so a title only the browser writes after hydration does not pass.
 */
test.describe("web-storefront auth screen titles", () => {
  const screens = [
    ["/login", "Sign in"],
    ["/signup", "Sign up"],
    ["/reset-password", "Reset your password"],
    ["/resend-verification", "Resend the confirmation email"],
  ] as const;

  for (const [pathname, screenName] of screens) {
    test(`${pathname} is titled with the tenant's name in the server's HTML`, async ({
      request,
    }) => {
      const response = await request.get(storefrontUrl(pathname));
      expect(response.status()).toBe(200);

      const html = await response.text();
      const titles = [...html.matchAll(/<title>(?<title>[^<]*)<\/title>/gu)];

      expect(titles.map((match) => match.groups?.title)).toEqual([
        `${screenName} | ${SEED_TENANT.name}`,
      ]);
    });

    test(`${pathname} is headed with its own name, under the tenant's`, async ({
      page,
    }) => {
      await page.goto(storefrontUrl(pathname));

      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        screenName
      );
      await expect(
        page.getByRole("main").getByText(SEED_TENANT.name, { exact: true })
      ).toBeVisible();
    });
  }
});

test("the sign-up form says beside the display name that comments show it", async ({
  page,
}) => {
  await page.goto(storefrontUrl("/signup"));

  await expect(page.getByLabel("Display name")).toHaveAccessibleDescription(
    "Shown beside your comments, where everyone who visits this site can see it. You can change it later in your account settings."
  );
});
