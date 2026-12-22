import { randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { signInAsAdmin } from "../src/admin";
import { applyScenarioSql, querySql, quoteSqlLiteral } from "../src/db";
import { uploadEpisodePages } from "../src/episode-pages";
import { fillField } from "../src/forms";
import { registerPayjpWebhook } from "../src/payjp";
import { shownWebhookUrl } from "../src/payment-providers";
import {
  PAYJP_CHECKOUT_ADMIN,
  PAYJP_CHECKOUT_EPISODE,
  PAYJP_CHECKOUT_EPISODE_PATH,
  PAYJP_CHECKOUT_READER,
  PAYJP_CHECKOUT_SCENARIO,
} from "../src/scenarios/payjp-checkout";
import { episodePageLabel } from "../src/scenarios/viewer-pages";
import { signInAsMember } from "../src/storefront";
import {
  PAYJP_BASE_URL,
  WEB_ADMIN_PAYJP_BASE_URL,
  WEB_STOREFRONT_PAYJP_BASE_URL,
} from "../src/urls";

/**
 * A reader buying an episode through PAY.JP, against the stack's stand-in for
 * PAY.JP: the gate starts a Checkout Session at the stand-in and sends the
 * reader to its checkout page, where paying delivers
 * `checkout.session.completed` to the tenant's webhook URL. publira server
 * reads the session and its payment flow back from the stand-in and records
 * the purchase, and the reader comes back to the episode open.
 */

/**
 * Takes the tenant's payments through PAY.JP, which is what lets the gate
 * sell. The webhook URL the console shows is registered with the stand-in
 * under the secret key entered, as an operator registers it in PAY.JP's
 * dashboard, and the webhook token that answers is stored beside the key.
 *
 * The key is a new one each run, an account of its own at the stand-in, and a
 * live one, so the purchase is a sale.
 */
const takePaymentsThroughPayjp = async (page: Page) => {
  await signInAsAdmin(
    page,
    PAYJP_CHECKOUT_ADMIN,
    "/integrations/payment",
    WEB_ADMIN_PAYJP_BASE_URL
  );
  const provider = page.getByRole("combobox", { name: "Payment provider" });
  await provider.click();
  await page.getByRole("option", { name: "PAY.JP" }).click();
  await expect(provider).toContainText("PAY.JP");

  await page.getByRole("checkbox", { name: "Enable payments" }).click();
  const secretKey = `sk_live_${randomUUID().replaceAll("-", "")}`;
  await fillField(page.getByLabel(/^Secret key/u), secretKey);

  const webhookToken = await registerPayjpWebhook(
    secretKey,
    await shownWebhookUrl(page, "payjp")
  );

  await fillField(page.getByLabel(/^Webhook token/u), webhookToken);
  await page.getByRole("button", { exact: true, name: "Add provider" }).click();
  await expect(page.getByText("PAY.JP was added.")).toBeVisible();
};

/** The purchases the reader `email` holds of the tenant through PAY.JP. */
const purchasesOf = (email: string) =>
  Number(
    querySql(`
      SELECT COUNT(*)
      FROM purchases p
      JOIN users u ON u.id = p.user_id
      WHERE u.email = ${quoteSqlLiteral(email)}
        AND p.provider = 'payjp';
    `)
  );

test.describe.configure({ mode: "serial" });

test.describe("web-storefront PAY.JP checkout", () => {
  test.beforeAll(async ({ browser }) => {
    applyScenarioSql(PAYJP_CHECKOUT_SCENARIO);
    // The pages are what proves the checkout opened the episode.
    uploadEpisodePages(PAYJP_CHECKOUT_EPISODE.publicId);

    const page = await browser.newPage();

    try {
      await takePaymentsThroughPayjp(page);
    } finally {
      await page.close();
    }
  });

  test.afterAll(() => {
    applyScenarioSql(PAYJP_CHECKOUT_SCENARIO);
  });

  test("a reader who pays on PAY.JP's checkout page comes back to the episode open, bought", async ({
    page,
  }) => {
    await signInAsMember(
      page,
      PAYJP_CHECKOUT_READER,
      PAYJP_CHECKOUT_EPISODE_PATH,
      WEB_STOREFRONT_PAYJP_BASE_URL
    );

    await expect(page.getByText("You cannot read this episode")).toBeVisible();
    await page.getByRole("button", { name: "Buy this episode" }).click();

    await page.waitForURL(`${PAYJP_BASE_URL}/checkout/**`);
    await expect(
      page.getByRole("heading", { name: PAYJP_CHECKOUT_EPISODE.title })
    ).toBeVisible();
    await expect(page.getByText("¥500", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Pay" }).click();

    await page.waitForURL(
      (url) =>
        url.origin === new URL(WEB_STOREFRONT_PAYJP_BASE_URL).origin &&
        url.pathname.endsWith(PAYJP_CHECKOUT_EPISODE_PATH) &&
        url.searchParams.get("checkout") === "success"
    );
    await expect(
      page.locator(
        `canvas[aria-label="${episodePageLabel(PAYJP_CHECKOUT_EPISODE.title, 1)}"]`
      )
    ).toBeVisible();
    await expect(page.getByText("You cannot read this episode")).toHaveCount(0);
    expect(purchasesOf(PAYJP_CHECKOUT_READER.email)).toBe(1);
  });
});
