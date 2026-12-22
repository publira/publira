import { randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { signInAsAdmin } from "../src/admin";
import { applyScenarioSql, querySql, runSql } from "../src/db";
import { uploadEpisodePages } from "../src/episode-pages";
import { fillField } from "../src/forms";
import { clearMessagesTo, linkFrom, waitForMessageTo } from "../src/mail";
import type { Message } from "../src/mail";
import { shownWebhookUrl } from "../src/payment-providers";
import {
  SUBSCRIPTION_LIFECYCLE_ADMIN,
  SUBSCRIPTION_LIFECYCLE_EPISODE,
  SUBSCRIPTION_LIFECYCLE_PLAN,
  SUBSCRIPTION_LIFECYCLE_READERS,
  SUBSCRIPTION_LIFECYCLE_SCENARIO,
  SUBSCRIPTION_LIFECYCLE_TENANT_NAME,
} from "../src/scenarios/subscription-lifecycle";
import { episodePageLabel } from "../src/scenarios/viewer-pages";
import { signInAsMember } from "../src/storefront";
import {
  changeStripeSubscription,
  createStripePrice,
  registerStripeWebhook,
} from "../src/stripe";
import {
  STRIPE_BASE_URL,
  WEB_ADMIN_SUBSCRIPTION_LIFECYCLE_BASE_URL,
  WEB_STOREFRONT_SUBSCRIPTION_LIFECYCLE_BASE_URL,
} from "../src/urls";

/**
 * What becomes of a reader's subscription after its first payment, against
 * the stack's stand-in for Stripe, which brings about on request what Stripe
 * would over the periods that follow and delivers the events it sends for it:
 * a renewal that goes through, a renewal that does not, and the end of the
 * subscription, at the end of the period it was canceled for and after its
 * renewal failed. Each outcome is a reader of its own, who subscribes through
 * the checkout first, and is asserted where the reader meets it: the episode
 * the plan opens, My Page, and the mail.
 */

type Reader =
  (typeof SUBSCRIPTION_LIFECYCLE_READERS)[keyof typeof SUBSCRIPTION_LIFECYCLE_READERS];

const episodePath = `/series/${SUBSCRIPTION_LIFECYCLE_EPISODE.seriesPublicId}/episodes/${SUBSCRIPTION_LIFECYCLE_EPISODE.publicId}`;

const storefrontUrl = (path: string) =>
  new URL(path, WEB_STOREFRONT_SUBSCRIPTION_LIFECYCLE_BASE_URL).toString();

/** Whether `url` is the tenant's site at `path`. */
const onSite = (url: URL, path: string) =>
  url.origin ===
    new URL(WEB_STOREFRONT_SUBSCRIPTION_LIFECYCLE_BASE_URL).origin &&
  url.pathname.endsWith(path);

/**
 * Takes the tenant's payments through Stripe and answers the secret key it
 * stored. The webhook URL the console shows is registered with the stand-in
 * under that key, and the key is a new one each run, a test account of its
 * own, for the reason `storefront.checkout.spec.ts` gives.
 */
const takePaymentsThroughStripe = async (page: Page): Promise<string> => {
  await signInAsAdmin(
    page,
    SUBSCRIPTION_LIFECYCLE_ADMIN,
    "/integrations/payment",
    WEB_ADMIN_SUBSCRIPTION_LIFECYCLE_BASE_URL
  );
  const provider = page.getByRole("combobox", { name: "Payment provider" });
  await provider.click();
  await page.getByRole("option", { name: "Stripe" }).click();
  await expect(provider).toContainText("Stripe");

  await page.getByRole("checkbox", { name: "Enable payments" }).click();
  const secretKey = `sk_test_${randomUUID().replaceAll("-", "")}`;
  await fillField(page.getByLabel(/^Secret key/u), secretKey);

  const webhookSecret = await registerStripeWebhook(
    secretKey,
    await shownWebhookUrl(page, "stripe")
  );

  await fillField(page.getByLabel(/^Webhook signing secret/u), webhookSecret);
  await page.getByRole("button", { exact: true, name: "Add provider" }).click();
  await expect(page.getByText("Stripe was added.")).toBeVisible();

  return secretKey;
};

const planCard = (page: Page) =>
  page.getByRole("listitem").filter({
    has: page.getByRole("heading", { name: SUBSCRIPTION_LIFECYCLE_PLAN.name }),
  });

const planSection = (page: Page) =>
  page.getByRole("region", { name: "Your plan" });

/** The line of My Page's plan section that says when the plan renews. */
const renewsOn = (page: Page) => planSection(page).getByText(/^Renews on /u);

/** The id Stripe gave the subscription the reader's checkout started. */
const subscriptionIdOf = (reader: Reader): string =>
  querySql(`
    SELECT s.stripe_subscription_id
    FROM subscriptions s
    JOIN users u ON u.tenant_id = s.tenant_id AND u.id = s.user_id
    WHERE u.email = '${reader.email}';
  `);

/** Where the reader's subscription is recorded to stop opening the plan, in Unix seconds. */
const recordedPeriodEndOf = (reader: Reader): number =>
  Number(
    querySql(`
      SELECT extract(epoch FROM s.current_period_end)::bigint
      FROM subscriptions s
      JOIN users u ON u.tenant_id = s.tenant_id AND u.id = s.user_id
      WHERE u.email = '${reader.email}';
    `)
  );

/**
 * Sign the reader in and subscribe to the plan through the stand-in's
 * checkout, which delivers the webhook before it sends the reader back, so
 * the plan is on My Page when this returns. Answers the subscription's id,
 * which a change the stand-in is asked for names.
 */
const subscribe = async (page: Page, reader: Reader): Promise<string> => {
  await signInAsMember(
    page,
    reader,
    "/plans",
    WEB_STOREFRONT_SUBSCRIPTION_LIFECYCLE_BASE_URL
  );
  await planCard(page).getByRole("button", { name: "Subscribe" }).click();
  await page.waitForURL(`${STRIPE_BASE_URL}/checkout/**`);
  await page.getByRole("button", { name: "Pay" }).click();

  await page.waitForURL(
    (url) =>
      onSite(url, "/my") && url.searchParams.get("subscription") === "success"
  );
  await expect(
    planSection(page).getByText(SUBSCRIPTION_LIFECYCLE_PLAN.name)
  ).toBeVisible();
  await expect(renewsOn(page)).toBeVisible();

  return subscriptionIdOf(reader);
};

const expectEpisodeOpen = async (page: Page) => {
  await page.goto(storefrontUrl(episodePath));
  await expect(
    page.locator(
      `canvas[aria-label="${episodePageLabel(SUBSCRIPTION_LIFECYCLE_EPISODE.title, 1)}"]`
    )
  ).toBeVisible();
  await expect(page.getByText("You cannot read this episode")).toHaveCount(0);
};

const expectEpisodeClosed = async (page: Page) => {
  await page.goto(storefrontUrl(episodePath));
  await expect(page.getByText("You cannot read this episode")).toBeVisible();
  // The plan that ended is offered again, beside the purchase.
  await expect(
    page.getByRole("link", { exact: true, name: "Subscribe" })
  ).toBeVisible();
};

/**
 * The mail the reader is sent, which is the only one: their mail is cleared
 * before the change that sends it.
 */
const expectMail = async (
  reader: Reader,
  subject: string
): Promise<Message> => {
  const message = await waitForMessageTo(reader.email);
  expect(message.subject).toBe(
    `${SUBSCRIPTION_LIFECYCLE_TENANT_NAME} ${subject}`
  );
  expect(message.text).toContain(`Plan: ${SUBSCRIPTION_LIFECYCLE_PLAN.name}`);

  return message;
};

/** My Page and the plan page of a reader whose subscription has ended. */
const expectPlanEnded = async (page: Page, message: Message) => {
  // The mail leads to the plan page, where the reader can subscribe again.
  await page.goto(linkFrom(message, "/plans"));
  await expect(
    planCard(page).getByRole("button", { name: "Subscribe" })
  ).toBeVisible();

  await page.goto(storefrontUrl("/my"));
  await expect(
    planSection(page).getByText(SUBSCRIPTION_LIFECYCLE_PLAN.name)
  ).toBeVisible();
  await expect(
    planSection(page).getByText("This plan has ended.")
  ).toBeVisible();
  await expect(
    planSection(page).getByRole("link", { name: "See plans" })
  ).toBeVisible();
};

test.describe("web-storefront subscription lifecycle", () => {
  let secretKey = "";

  test.beforeAll(async ({ browser }) => {
    applyScenarioSql(SUBSCRIPTION_LIFECYCLE_SCENARIO);
    // The pages are what proves the subscription opens the episode.
    uploadEpisodePages(SUBSCRIPTION_LIFECYCLE_EPISODE.publicId);

    const page = await browser.newPage();

    try {
      secretKey = await takePaymentsThroughStripe(page);

      const priceId = await createStripePrice(secretKey, {
        amount: 980,
        currency: "jpy",
        interval: "month",
        name: SUBSCRIPTION_LIFECYCLE_PLAN.name,
      });

      // The plan bills the Price this run's account holds, which the
      // scenario cannot name ahead of the run.
      runSql(
        `UPDATE subscription_plans SET stripe_price_id = '${priceId}' WHERE public_id = '${SUBSCRIPTION_LIFECYCLE_PLAN.publicId}'`
      );
    } finally {
      await page.close();
    }
  });

  test.afterAll(() => {
    applyScenarioSql(SUBSCRIPTION_LIFECYCLE_SCENARIO);
  });

  test("a renewal Stripe is paid moves the plan on a period and mails the reader", async ({
    page,
  }) => {
    const reader = SUBSCRIPTION_LIFECYCLE_READERS.renewed;
    const subscriptionId = await subscribe(page, reader);
    const firstRenewal = await renewsOn(page).textContent();
    const firstPeriodEnd = recordedPeriodEndOf(reader);
    await clearMessagesTo(reader.email);

    await changeStripeSubscription(secretKey, subscriptionId, "renew");

    // The plan stays open for one more month: 28 to 31 days, whichever month
    // the run falls in.
    const days = (recordedPeriodEndOf(reader) - firstPeriodEnd) / 86_400;
    expect(days).toBeGreaterThanOrEqual(28);
    expect(days).toBeLessThanOrEqual(31);

    const message = await expectMail(reader, "subscription renewed");
    expect(message.text).toContain("Price paid: ¥980 (JPY)");
    expect(message.text).toContain(
      "This subscription was renewed in the payment provider's test mode."
    );

    // The mail leads to My Page, which names the end of the new period.
    await page.goto(linkFrom(message, "/my"));
    await expect(renewsOn(page)).toBeVisible();
    await expect(renewsOn(page)).not.toHaveText(firstRenewal ?? "");

    await expectEpisodeOpen(page);
  });

  test("a renewal Stripe fails to collect asks the reader to fix the payment and keeps the plan open meanwhile", async ({
    page,
  }) => {
    const reader = SUBSCRIPTION_LIFECYCLE_READERS.pastDue;
    const subscriptionId = await subscribe(page, reader);
    await clearMessagesTo(reader.email);

    await changeStripeSubscription(secretKey, subscriptionId, "fail_payment");

    const message = await expectMail(reader, "subscription payment failed");
    expect(message.text).toContain("Amount due: ¥980 (JPY)");
    expect(message.text).toContain("The payment will be tried again on ");

    await page.goto(linkFrom(message, "/my"));
    await expect(
      planSection(page).getByText(
        "Your last payment did not go through. Update your payment method under Manage billing to keep reading."
      )
    ).toBeVisible();
    await expect(
      planSection(page).getByRole("button", { name: "Manage billing" })
    ).toBeVisible();

    // Stripe is still retrying, so the reader reads on through the grace.
    await expectEpisodeOpen(page);
  });

  test("a subscription canceled for the end of its period runs until then, and then closes the plan and mails the reader", async ({
    page,
  }) => {
    const reader = SUBSCRIPTION_LIFECYCLE_READERS.canceled;
    const subscriptionId = await subscribe(page, reader);
    const renewal = (await renewsOn(page).textContent()) ?? "";
    const periodEnd = /^Renews on (?<date>.+)\.$/u.exec(renewal)?.groups?.date;
    expect(periodEnd).toBeTruthy();

    // The reader cancels in the customer portal.
    await changeStripeSubscription(
      secretKey,
      subscriptionId,
      "cancel_at_period_end"
    );

    await page.reload();
    await expect(
      planSection(page).getByText(
        `Ends on ${periodEnd}. You can keep reading until then.`
      )
    ).toBeVisible();
    await expect(renewsOn(page)).toHaveCount(0);
    await expectEpisodeOpen(page);

    await clearMessagesTo(reader.email);
    await changeStripeSubscription(secretKey, subscriptionId, "end");

    const message = await expectMail(reader, "subscription ended");
    await expectPlanEnded(page, message);
    await expectEpisodeClosed(page);
  });

  test("a subscription Stripe cancels after its renewal failed closes the plan and mails the reader", async ({
    page,
  }) => {
    const reader = SUBSCRIPTION_LIFECYCLE_READERS.lapsed;
    const subscriptionId = await subscribe(page, reader);
    await clearMessagesTo(reader.email);

    await changeStripeSubscription(secretKey, subscriptionId, "fail_payment");
    await expectMail(reader, "subscription payment failed");
    await clearMessagesTo(reader.email);

    // The last retry fails too, and Stripe cancels the subscription.
    await changeStripeSubscription(
      secretKey,
      subscriptionId,
      "fail_last_payment"
    );

    const message = await expectMail(reader, "subscription ended");
    await expectPlanEnded(page, message);
    await expectEpisodeClosed(page);
  });
});
