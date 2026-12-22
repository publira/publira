import { randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { signInAsAdmin } from "../src/admin";
import { applyScenarioSql, querySql, quoteSqlLiteral } from "../src/db";
import { uploadEpisodePages } from "../src/episode-pages";
import { fillField } from "../src/forms";
import { waitForWorkerToLetGo } from "../src/outbox";
import { shownWebhookUrl } from "../src/payment-providers";
import { registerPaypayMerchant } from "../src/paypay";
import {
  PAYPAY_CHECKOUT_ADMIN,
  PAYPAY_CHECKOUT_EPISODE,
  PAYPAY_CHECKOUT_EPISODE_PATH,
  PAYPAY_CHECKOUT_READER,
  PAYPAY_CHECKOUT_SCENARIO,
  PAYPAY_CHECKOUT_TENANT,
} from "../src/scenarios/paypay-checkout";
import { episodePageLabel } from "../src/scenarios/viewer-pages";
import { signInAsMember } from "../src/storefront";
import {
  PAYPAY_BASE_URL,
  WEB_ADMIN_PAYPAY_BASE_URL,
  WEB_STOREFRONT_PAYPAY_BASE_URL,
} from "../src/urls";

/**
 * A reader buying an episode through PayPay, against the stack's stand-in for
 * PayPay: the gate makes a payment code at the stand-in and sends the reader
 * to its payment page, where paying notifies the tenant's webhook URL that the
 * payment completed. The notification carries nothing anyone could not have
 * sent, so publira server reads the payment back from the stand-in before it
 * records the purchase, and the reader comes back to the episode open.
 */

/**
 * Takes the tenant's payments through PayPay, which is what lets the gate
 * sell. The key, its secret, and the merchant are registered with the
 * stand-in together with the webhook URL the console shows, as PayPay for
 * Developers issues a merchant its key and is told where to notify it.
 *
 * The key is a new one each run, a merchant of its own at the stand-in, and a
 * production one, the Environment left empty, so the purchase is a sale.
 */
const takePaymentsThroughPaypay = async (page: Page) => {
  await signInAsAdmin(
    page,
    PAYPAY_CHECKOUT_ADMIN,
    "/integrations/payment",
    WEB_ADMIN_PAYPAY_BASE_URL
  );
  const provider = page.getByRole("combobox", { name: "Payment provider" });
  await provider.click();
  await page.getByRole("option", { name: "PayPay" }).click();
  await expect(provider).toContainText("PayPay");

  await page.getByRole("checkbox", { name: "Enable payments" }).click();

  const merchant = {
    apiKey: `a_${randomUUID().replaceAll("-", "")}`,
    apiSecret: randomUUID(),
    merchantId: String(Temporal.Now.instant().epochMilliseconds),
    webhookURL: await shownWebhookUrl(page, "paypay"),
  };

  await registerPaypayMerchant(merchant);
  await fillField(page.getByLabel(/^API key/u), merchant.apiKey);
  await fillField(page.getByLabel(/^API secret/u), merchant.apiSecret);
  await fillField(page.getByLabel(/^Merchant ID/u), merchant.merchantId);
  await page.getByRole("button", { exact: true, name: "Add provider" }).click();
  await expect(page.getByText("PayPay was added.")).toBeVisible();
};

/** The purchases the reader `email` holds of the tenant through PayPay. */
const purchasesOf = (email: string) =>
  Number(
    querySql(`
      SELECT COUNT(*)
      FROM purchases p
      JOIN users u ON u.id = p.user_id
      WHERE u.email = ${quoteSqlLiteral(email)}
        AND p.provider = 'paypay';
    `)
  );

test.describe.configure({ mode: "serial" });

test.describe("web-storefront PayPay checkout", () => {
  test.beforeAll(async ({ browser }) => {
    applyScenarioSql(PAYPAY_CHECKOUT_SCENARIO);
    // The pages are what proves the checkout opened the episode.
    uploadEpisodePages(PAYPAY_CHECKOUT_EPISODE.publicId);

    const page = await browser.newPage();

    try {
      await takePaymentsThroughPaypay(page);
    } finally {
      await page.close();
    }
  });

  // Starting the checkout also queued the worker's own read of its payment,
  // which can still be running once the reader is back on the episode.
  // Starting over deletes the tenant and the episode under it otherwise.
  test.afterAll(async () => {
    await waitForWorkerToLetGo(PAYPAY_CHECKOUT_TENANT.publicId);
    applyScenarioSql(PAYPAY_CHECKOUT_SCENARIO);
  });

  test("a reader who pays on PayPay's payment page comes back to the episode open, bought", async ({
    page,
  }) => {
    await signInAsMember(
      page,
      PAYPAY_CHECKOUT_READER,
      PAYPAY_CHECKOUT_EPISODE_PATH,
      WEB_STOREFRONT_PAYPAY_BASE_URL
    );

    await expect(page.getByText("You cannot read this episode")).toBeVisible();
    await page.getByRole("button", { name: "Buy this episode" }).click();

    await page.waitForURL(`${PAYPAY_BASE_URL}/codes/**`);
    await expect(
      page.getByRole("heading", { name: PAYPAY_CHECKOUT_EPISODE.title })
    ).toBeVisible();
    await expect(page.getByText("¥500", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Pay" }).click();

    await page.waitForURL(
      (url) =>
        url.origin === new URL(WEB_STOREFRONT_PAYPAY_BASE_URL).origin &&
        url.pathname.endsWith(PAYPAY_CHECKOUT_EPISODE_PATH) &&
        url.searchParams.get("checkout") === "success"
    );
    await expect(
      page.locator(
        `canvas[aria-label="${episodePageLabel(PAYPAY_CHECKOUT_EPISODE.title, 1)}"]`
      )
    ).toBeVisible();
    await expect(page.getByText("You cannot read this episode")).toHaveCount(0);
    expect(purchasesOf(PAYPAY_CHECKOUT_READER.email)).toBe(1);
  });
});
