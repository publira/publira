import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { signInAsAdmin } from "../src/admin";
import { applyScenarioSql, quoteSqlLiteral, runSql } from "../src/db";
import { uploadEpisodePages } from "../src/episode-pages";
import { takePaymentsThroughStripe } from "../src/payment-providers";
import {
  STOREFRONT_SUBSCRIPTIONS_ADMIN,
  STOREFRONT_SUBSCRIPTIONS_EPISODE,
  STOREFRONT_SUBSCRIPTIONS_LABEL,
  STOREFRONT_SUBSCRIPTIONS_OTHER_EPISODE,
  STOREFRONT_SUBSCRIPTIONS_PLAN,
  STOREFRONT_SUBSCRIPTIONS_READER,
  STOREFRONT_SUBSCRIPTIONS_SCENARIO,
  STOREFRONT_SUBSCRIPTIONS_SERIES,
} from "../src/scenarios/storefront-subscriptions";
import { signInAsMember } from "../src/storefront";
import { createStripePrice } from "../src/stripe";
import {
  storefrontUrl,
  STRIPE_BASE_URL,
  WEB_ADMIN_SUBSCRIPTIONS_BASE_URL,
  WEB_STOREFRONT_SUBSCRIPTIONS_BASE_URL,
} from "../src/urls";
import { episodePageImage, lockedMessage } from "../src/viewer";

/**
 * A reader subscribing to a plan of a label through Stripe Checkout, against
 * the stack's stand-in for Stripe: they find the plan at the gate of an
 * episode it opens, leave the checkout once and pay it the second time, read
 * the episode, find the plan on My Page, and open the billing portal from
 * there. The tenant's console then shows the subscription on their page.
 */

const episodePath = `/series/${STOREFRONT_SUBSCRIPTIONS_SERIES.publicId}/episodes/${STOREFRONT_SUBSCRIPTIONS_EPISODE.publicId}`;
const otherEpisodePath = `/series/${STOREFRONT_SUBSCRIPTIONS_OTHER_EPISODE.seriesPublicId}/episodes/${STOREFRONT_SUBSCRIPTIONS_OTHER_EPISODE.publicId}`;

/** Whether `url` is the tenant's site at `path`. */
const onSite = (url: URL, path: string) =>
  url.origin === new URL(WEB_STOREFRONT_SUBSCRIPTIONS_BASE_URL).origin &&
  url.pathname.endsWith(path);

const plansLink = (page: Page) =>
  page.getByRole("link", { exact: true, name: "See plans" });

const planCard = (page: Page) =>
  page.getByRole("listitem").filter({
    has: page.getByRole("heading", {
      name: STOREFRONT_SUBSCRIPTIONS_PLAN.name,
    }),
  });

/** The stand-in's checkout page, headed by the plan's product and its price. */
const expectCheckout = async (page: Page) => {
  await page.waitForURL(`${STRIPE_BASE_URL}/checkout/**`);
  await expect(
    page.getByRole("heading", { name: STOREFRONT_SUBSCRIPTIONS_PLAN.name })
  ).toBeVisible();
  await expect(page.getByText("¥980", { exact: true })).toBeVisible();
};

const planSection = (page: Page) =>
  page.getByRole("region", { name: "Your plan" });

test.describe.configure({ mode: "serial" });

test.describe("web-storefront subscriptions", () => {
  test.beforeAll(async ({ browser }) => {
    applyScenarioSql(STOREFRONT_SUBSCRIPTIONS_SCENARIO);
    // The pages are what proves the subscription opened the episode.
    uploadEpisodePages(STOREFRONT_SUBSCRIPTIONS_EPISODE.publicId);

    const page = await browser.newPage();

    try {
      const secretKey = await takePaymentsThroughStripe(
        page,
        WEB_ADMIN_SUBSCRIPTIONS_BASE_URL,
        { admin: STOREFRONT_SUBSCRIPTIONS_ADMIN }
      );

      const priceId = await createStripePrice(secretKey, {
        amount: 980,
        currency: "jpy",
        interval: "month",
        name: STOREFRONT_SUBSCRIPTIONS_PLAN.name,
      });

      // The plan bills the Price this run's account holds, which the
      // scenario cannot name ahead of the run.
      runSql(
        `UPDATE subscription_plans SET stripe_price_id = ${quoteSqlLiteral(priceId)} WHERE public_id = ${quoteSqlLiteral(STOREFRONT_SUBSCRIPTIONS_PLAN.publicId)}`
      );
    } finally {
      await page.close();
    }
  });

  test.afterAll(() => {
    applyScenarioSql(STOREFRONT_SUBSCRIPTIONS_SCENARIO);
  });

  test("a reader subscribes from the gate of an episode the plan opens and reads it", async ({
    page,
  }) => {
    await signInAsMember(
      page,
      STOREFRONT_SUBSCRIPTIONS_READER,
      otherEpisodePath,
      WEB_STOREFRONT_SUBSCRIPTIONS_BASE_URL
    );
    // The plan opens the label, and this series is filed under none.
    await expect(lockedMessage(page)).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Buy for ¥300" })
    ).toBeVisible();
    await expect(plansLink(page)).toHaveCount(0);

    await page.goto(
      storefrontUrl(episodePath, WEB_STOREFRONT_SUBSCRIPTIONS_BASE_URL)
    );
    await expect(lockedMessage(page)).toBeVisible();
    await plansLink(page).click();

    await page.waitForURL((url) => onSite(url, "/plans"));
    const card = planCard(page);
    await expect(card.getByText("¥980 a month")).toBeVisible();
    await expect(
      card.getByText("Covers the works of these labels:")
    ).toBeVisible();
    await expect(
      card.getByRole("link", { name: STOREFRONT_SUBSCRIPTIONS_LABEL.name })
    ).toBeVisible();

    // Leaving the checkout brings the reader back to the plans, charged
    // nothing.
    await card.getByRole("button", { name: "Subscribe" }).click();
    await expectCheckout(page);
    await page.getByRole("link", { name: "Cancel" }).click();
    await page.waitForURL(
      (url) =>
        onSite(url, "/plans") &&
        url.searchParams.get("subscription") === "cancelled"
    );
    await expect(
      page.getByText(
        "The subscription was cancelled. You have not been charged."
      )
    ).toBeVisible();

    // The checkout they left is still the one they pay.
    await planCard(page).getByRole("button", { name: "Subscribe" }).click();
    await expectCheckout(page);
    await page.getByRole("button", { name: "Pay" }).click();

    await page.waitForURL(
      (url) =>
        onSite(url, "/my") && url.searchParams.get("subscription") === "success"
    );
    // The stand-in delivers the webhook before it sends the reader back, so
    // the plan is recorded by the time My Page reads it.
    await expect(
      page.getByText("Thank you for subscribing. Your plan has started.")
    ).toBeVisible();
    await expect(
      planSection(page).getByText(STOREFRONT_SUBSCRIPTIONS_PLAN.name)
    ).toBeVisible();
    await expect(planSection(page).getByText(/^Renews on /u)).toBeVisible();

    await page.goto(
      storefrontUrl(episodePath, WEB_STOREFRONT_SUBSCRIPTIONS_BASE_URL)
    );
    await expect(
      episodePageImage(page, STOREFRONT_SUBSCRIPTIONS_EPISODE.title, 1)
    ).toBeVisible();
    await expect(lockedMessage(page)).toHaveCount(0);
    await expect(page.getByText("Included in your plan")).toBeVisible();
    await expect(page.getByText("¥300", { exact: true })).toHaveCount(0);

    // The series' list says so as well, where it quoted the price.
    await page.goto(
      storefrontUrl(
        `/series/${STOREFRONT_SUBSCRIPTIONS_SERIES.publicId}`,
        WEB_STOREFRONT_SUBSCRIPTIONS_BASE_URL
      )
    );

    const row = page
      .getByRole("listitem")
      .filter({ hasText: STOREFRONT_SUBSCRIPTIONS_EPISODE.title });

    await expect(row.getByText("Included in your plan")).toBeVisible();
    await expect(row.getByText("¥300", { exact: true })).toHaveCount(0);

    // One reader holds one plan, so the plan page offers no second one.
    await page.goto(
      storefrontUrl("/plans", WEB_STOREFRONT_SUBSCRIPTIONS_BASE_URL)
    );
    await expect(
      page.getByText(
        `You are subscribed to ${STOREFRONT_SUBSCRIPTIONS_PLAN.name}.`
      )
    ).toBeVisible();
    await expect(
      planCard(page).getByRole("button", { name: "Subscribe" })
    ).toHaveCount(0);
  });

  test("the subscriber opens the billing portal from My Page and comes back", async ({
    page,
  }) => {
    await signInAsMember(
      page,
      STOREFRONT_SUBSCRIPTIONS_READER,
      "/my",
      WEB_STOREFRONT_SUBSCRIPTIONS_BASE_URL
    );
    await planSection(page)
      .getByRole("button", { name: "Manage billing" })
      .click();

    await page.waitForURL(`${STRIPE_BASE_URL}/billing/**`);
    await expect(page.getByRole("heading", { name: "Billing" })).toBeVisible();
    await page.getByRole("link", { name: "Return to the site" }).click();

    await page.waitForURL((url) => onSite(url, "/my"));
    await expect(
      planSection(page).getByText(STOREFRONT_SUBSCRIPTIONS_PLAN.name)
    ).toBeVisible();
  });

  test("the reader's page in the console shows the plan they subscribed to", async ({
    page,
  }) => {
    await signInAsAdmin(
      page,
      STOREFRONT_SUBSCRIPTIONS_ADMIN,
      `/readers/${STOREFRONT_SUBSCRIPTIONS_READER.publicId}`,
      WEB_ADMIN_SUBSCRIPTIONS_BASE_URL
    );

    const row = page
      .locator("section")
      .filter({
        has: page.getByRole("heading", {
          exact: true,
          level: 2,
          name: "Subscriptions",
        }),
      })
      .getByRole("row")
      .filter({ hasText: STOREFRONT_SUBSCRIPTIONS_PLAN.name });

    await expect(row.getByText("Active", { exact: true })).toBeVisible();
    await expect(row.getByText(/^Paid until /u)).toBeVisible();
    await expect(row.getByText("Renews automatically")).toBeVisible();
    await expect(row.getByText("Stripe", { exact: true })).toBeVisible();

    await row
      .getByRole("link", { name: STOREFRONT_SUBSCRIPTIONS_PLAN.name })
      .click();
    await page.waitForURL(
      `**/subscription-plans/${STOREFRONT_SUBSCRIPTIONS_PLAN.publicId}`
    );
  });

  test("a reader who subscribed in the App Store manages it there, not in Stripe", async ({
    page,
  }) => {
    // The row is this test's own. The scenario leaves the plan with no
    // subscriber, which is what the screenshots of the plan list show.
    runSql(`
      DELETE FROM subscriptions
      WHERE id = '018f11a0-000c-7000-8000-000000000001';
      DELETE FROM users WHERE public_id = 'SbsfMMBRAAA2';
      WITH reader AS (
        INSERT INTO users (
          id, tenant_id, public_id, email, password_hash, name, status, email_verified_at
        )
        SELECT
          '018f11a0-0002-7000-8000-000000000003'::uuid,
          t.id,
          'SbsfMMBRAAA2',
          'subs-store-reader@example.com',
          '$2a$10$yVRuW12eeOkFrL7mrE3g4u1vuln1qwz9NVMWzolO13RqeMtwAb7ma',
          'Store Plan Reader',
          'active',
          NOW()
        FROM tenants t
        WHERE t.public_id = 'SbsfTNNTAAA1'
        RETURNING id, tenant_id
      )
      INSERT INTO subscriptions (
        id, tenant_id, user_id, plan_id, provider,
        store_subscription_id, store_product_id, status, current_period_end
      )
      SELECT
        '018f11a0-000c-7000-8000-000000000001'::uuid,
        reader.tenant_id,
        reader.id,
        p.id,
        'app_store',
        '2000000500000001',
        'night_pass_monthly',
        'active',
        NOW() + INTERVAL '20 days'
      FROM reader
      JOIN subscription_plans p
        ON p.tenant_id = reader.tenant_id
        AND p.public_id = ${quoteSqlLiteral(STOREFRONT_SUBSCRIPTIONS_PLAN.publicId)};
    `);

    await signInAsMember(
      page,
      {
        email: "subs-store-reader@example.com",
        password: "memberpass",
      },
      "/my",
      WEB_STOREFRONT_SUBSCRIPTIONS_BASE_URL
    );

    const section = planSection(page);
    await expect(
      section.getByText(STOREFRONT_SUBSCRIPTIONS_PLAN.name)
    ).toBeVisible();
    await expect(section.getByText(/^Renews on /u)).toBeVisible();
    await expect(
      section.getByText("Billed through the App Store.")
    ).toBeVisible();
    await expect(
      section.getByRole("link", { name: "Manage in the App Store" })
    ).toHaveAttribute("href", "https://apps.apple.com/account/subscriptions");
    await expect(
      section.getByRole("button", { name: "Manage billing" })
    ).toHaveCount(0);

    await page.goto(
      storefrontUrl("/plans", WEB_STOREFRONT_SUBSCRIPTIONS_BASE_URL)
    );
    await expect(
      page.getByText(
        `You are subscribed to ${STOREFRONT_SUBSCRIPTIONS_PLAN.name} through the App Store.`
      )
    ).toBeVisible();
    await expect(
      planCard(page).getByRole("button", { name: "Subscribe" })
    ).toHaveCount(0);
  });
});
