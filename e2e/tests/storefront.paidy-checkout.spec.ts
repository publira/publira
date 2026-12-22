import { randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { signInAsAdmin } from "../src/admin";
import { applyScenarioSql, querySql, quoteSqlLiteral } from "../src/db";
import { uploadEpisodePages } from "../src/episode-pages";
import { fillField } from "../src/forms";
import {
  notifyPaidyRefund,
  paidyRefunds,
  routePaidyCheckout,
} from "../src/paidy";
import { shownWebhookUrl } from "../src/payment-providers";
import {
  PAIDY_CHECKOUT_ADMIN,
  PAIDY_CHECKOUT_EPISODE,
  PAIDY_CHECKOUT_EPISODE_PATH,
  PAIDY_CHECKOUT_READERS,
  PAIDY_CHECKOUT_SCENARIO,
} from "../src/scenarios/paidy-checkout";
import { episodePageLabel } from "../src/scenarios/viewer-pages";
import { signInAsMember } from "../src/storefront";
import {
  WEB_ADMIN_PAIDY_BASE_URL,
  WEB_STOREFRONT_PAIDY_BASE_URL,
} from "../src/urls";

/**
 * Readers buying an episode through Paidy, against the stack's stand-in for
 * Paidy and its fake of Paidy Checkout: the gate sends each reader to the
 * storefront's payment page, which asks for the name and the billing address
 * and opens Paidy Checkout. One reader authorizes the payment there, which
 * the page hands to publira server, which captures it at the stand-in, and
 * comes back to the episode open; another closes Paidy Checkout and comes back
 * to the episode's cancel page with nothing bought. A third buys it the same
 * way, and the tenant administrator refunds the purchase from the Purchases
 * screen through the stand-in, part of the price first and the rest once
 * Paidy has notified the refund, which closes the episode to the reader.
 */

/** What the tenant's payments through Paidy are taken with. */
interface PaidyAccount {
  /** The secret key the console stored, which names the stand-in's account. */
  secretKey: string;
  /** The URL the console shows for Paidy's notifications. */
  webhookUrl: string;
}

/**
 * Takes the tenant's payments through Paidy, which is what lets the gate
 * sell, and answers the secret key and the webhook URL the console shows.
 * The keys are a new pair each run, an account of their own at the stand-in,
 * and live ones, so the purchase is a sale.
 */
const takePaymentsThroughPaidy = async (page: Page): Promise<PaidyAccount> => {
  await signInAsAdmin(
    page,
    PAIDY_CHECKOUT_ADMIN,
    "/integrations/payment",
    WEB_ADMIN_PAIDY_BASE_URL
  );
  const provider = page.getByRole("combobox", { name: "Payment provider" });
  await provider.click();
  await page.getByRole("option", { name: "Paidy" }).click();
  await expect(provider).toContainText("Paidy");

  await page.getByRole("checkbox", { name: "Enable payments" }).click();
  const account = `live_${randomUUID().replaceAll("-", "")}`;
  await fillField(page.getByLabel(/^Public key/u), `pk_${account}`);
  const secretKey = `sk_${account}`;
  await fillField(page.getByLabel(/^Secret key/u), secretKey);
  const webhookUrl = await shownWebhookUrl(page, "paidy");
  await page.getByRole("button", { exact: true, name: "Add provider" }).click();
  await expect(page.getByText("Paidy was added.")).toBeVisible();

  return { secretKey, webhookUrl };
};

/**
 * Buy the episode at its gate, fill in the payment page, and open Paidy
 * Checkout, which names what the checkout charges.
 */
const openPaidyCheckout = async (page: Page) => {
  await expect(page.getByText("You cannot read this episode")).toBeVisible();
  await page.getByRole("button", { name: "Buy this episode" }).click();

  await page.waitForURL(
    (url) =>
      url.origin === new URL(WEB_STOREFRONT_PAIDY_BASE_URL).origin &&
      url.pathname.includes("/pay/paidy/")
  );
  await page.getByLabel("Family name").fill("Yamada");
  await page.getByLabel("Given name").fill("Hanako");
  await page.getByLabel("Postal code").fill("100-0001");
  await page.getByLabel("Prefecture").fill("Tokyo");
  await page.getByLabel("City").fill("Chiyoda");
  await page.getByLabel("Street address").fill("1-1");
  await page.getByRole("button", { name: "Continue to payment" }).click();

  const checkout = page.getByRole("dialog", { name: "Paidy Checkout" });
  await expect(checkout.getByText("Amount: 500 JPY")).toBeVisible();
  await expect(checkout.getByText("Buyer: Yamada Hanako")).toBeVisible();

  return checkout;
};

/** Whether the episode's checkout came back to its page as `outcome`. */
const backOnEpisode = (outcome: "cancelled" | "success") => (url: URL) =>
  url.origin === new URL(WEB_STOREFRONT_PAIDY_BASE_URL).origin &&
  url.pathname.endsWith(PAIDY_CHECKOUT_EPISODE_PATH) &&
  url.searchParams.get("checkout") === outcome;

/** The ID at Paidy of the payment of the reader `email`'s one purchase. */
const paymentOf = (email: string) =>
  querySql(`
    SELECT p.provider_payment_id
    FROM purchases p
    JOIN users u ON u.id = p.user_id
    WHERE u.email = ${quoteSqlLiteral(email)}
      AND p.provider = 'paidy';
  `);

/** The purchases the reader `email` holds of the tenant. */
const purchasesOf = (email: string) =>
  Number(
    querySql(`
      SELECT COUNT(*)
      FROM purchases p
      JOIN users u ON u.id = p.user_id
      WHERE u.email = ${quoteSqlLiteral(email)}
        AND p.provider = 'paidy';
    `)
  );

test.describe.configure({ mode: "serial" });

test.describe("web-storefront Paidy checkout", () => {
  let paidy: PaidyAccount;

  test.beforeAll(async ({ browser }) => {
    applyScenarioSql(PAIDY_CHECKOUT_SCENARIO);
    // The pages are what proves the checkout opened the episode.
    uploadEpisodePages(PAIDY_CHECKOUT_EPISODE.publicId);

    const page = await browser.newPage();

    try {
      paidy = await takePaymentsThroughPaidy(page);
    } finally {
      await page.close();
    }
  });

  test.afterAll(() => {
    applyScenarioSql(PAIDY_CHECKOUT_SCENARIO);
  });

  test("a reader who authorizes the payment in Paidy Checkout comes back to the episode open", async ({
    page,
  }) => {
    await routePaidyCheckout(page);
    await signInAsMember(
      page,
      PAIDY_CHECKOUT_READERS.payer,
      PAIDY_CHECKOUT_EPISODE_PATH,
      WEB_STOREFRONT_PAIDY_BASE_URL
    );

    const checkout = await openPaidyCheckout(page);
    await checkout.getByRole("button", { name: "Authorize" }).click();

    await page.waitForURL(backOnEpisode("success"));
    await expect(
      page.locator(
        `canvas[aria-label="${episodePageLabel(PAIDY_CHECKOUT_EPISODE.title, 1)}"]`
      )
    ).toBeVisible();
    await expect(page.getByText("You cannot read this episode")).toHaveCount(0);
    expect(purchasesOf(PAIDY_CHECKOUT_READERS.payer.email)).toBe(1);
  });

  test("a reader who closes Paidy Checkout comes back to the cancel page with nothing bought", async ({
    page,
  }) => {
    await routePaidyCheckout(page);
    await signInAsMember(
      page,
      PAIDY_CHECKOUT_READERS.leaver,
      PAIDY_CHECKOUT_EPISODE_PATH,
      WEB_STOREFRONT_PAIDY_BASE_URL
    );

    const checkout = await openPaidyCheckout(page);
    await checkout.getByRole("button", { name: "Close" }).click();

    await page.waitForURL(backOnEpisode("cancelled"));
    await expect(page.getByText("You cannot read this episode")).toBeVisible();
    expect(purchasesOf(PAIDY_CHECKOUT_READERS.leaver.email)).toBe(0);
  });

  test("the tenant administrator refunds a purchase made through Paidy from the Purchases screen, in part and then the rest", async ({
    page,
  }) => {
    // A checkout, two refunds, and the notifications of both.
    test.setTimeout(120_000);

    const reader = PAIDY_CHECKOUT_READERS.refunded;
    await routePaidyCheckout(page);
    await signInAsMember(
      page,
      reader,
      PAIDY_CHECKOUT_EPISODE_PATH,
      WEB_STOREFRONT_PAIDY_BASE_URL
    );
    const checkout = await openPaidyCheckout(page);
    await checkout.getByRole("button", { name: "Authorize" }).click();
    await page.waitForURL(backOnEpisode("success"));
    await expect(page.getByText("You cannot read this episode")).toHaveCount(0);

    const paymentId = paymentOf(reader.email);
    expect(paymentId).toMatch(/^pay_/u);

    await signInAsAdmin(
      page,
      PAIDY_CHECKOUT_ADMIN,
      "/purchases",
      WEB_ADMIN_PAIDY_BASE_URL
    );
    await page
      .getByRole("link", {
        name: `View the purchase of ${PAIDY_CHECKOUT_EPISODE.title} by ${reader.name}`,
      })
      .click();

    // The name is the whole title. A substring would also match the refund
    // confirmation, "Refund this purchase?", while that dialog is still
    // closing.
    const drawer = page.getByRole("dialog", { exact: true, name: "Purchase" });
    await expect(drawer).toContainText("Paidy");
    await expect(drawer).toContainText("Active");

    const confirmation = page.getByRole("dialog", {
      name: "Refund this purchase?",
    });

    const amount = confirmation.getByRole("spinbutton", {
      name: /Amount to refund/u,
    });

    const reason = confirmation.getByRole("textbox", { name: /Reason/u });

    await drawer.getByRole("button", { exact: true, name: "Refund" }).click();
    await expect(amount).toHaveValue("500");
    await fillField(amount, "200");
    await fillField(reason, "Half of the pages would not load.");
    await confirmation
      .getByRole("button", { exact: true, name: "Refund" })
      .click();

    // Paidy made the refund at once, and the purchase waits for its
    // notification with the episode still open to the reader.
    await expect(
      page.getByText("A refund of ¥200 was requested.")
    ).toBeVisible();
    await expect(drawer).toContainText("Refund requested");
    await expect(drawer).not.toContainText("Closed to the reader");
    const partial = await paidyRefunds(paidy.secretKey, paymentId);
    expect(partial.map((made) => made.amount)).toEqual([200]);
    expect(partial[0]?.metadata).toHaveProperty("publira_refund_key");

    const first = await notifyPaidyRefund(
      paidy.secretKey,
      paymentId,
      paidy.webhookUrl
    );

    expect(first.status).toBe(200);
    await page.reload();
    await expect(drawer).toContainText("Partly refunded");
    await expect(drawer).not.toContainText("Refund requested");

    // The rest is what the dialog starts at now, and refunding it closes the
    // episode to the reader at once.
    await drawer.getByRole("button", { exact: true, name: "Refund" }).click();
    await expect(amount).toHaveValue("300");
    await fillField(reason, "The reader asked for the rest back.");
    await confirmation
      .getByRole("button", { exact: true, name: "Refund" })
      .click();

    await expect(
      page.getByText("A refund of ¥300 was requested.")
    ).toBeVisible();
    await expect(drawer).toContainText("Refunded by staff");
    await expect(
      drawer.getByRole("button", { exact: true, name: "Refund" })
    ).toHaveCount(0);
    const full = await paidyRefunds(paidy.secretKey, paymentId);
    expect(full.map((made) => made.amount)).toEqual([200, 300]);

    const second = await notifyPaidyRefund(
      paidy.secretKey,
      paymentId,
      paidy.webhookUrl
    );

    expect(second.status).toBe(200);
    await page.reload();
    await expect(drawer).not.toContainText("Refund requested");
    // What was paid, and as much refunded.
    await expect(drawer.getByText("¥500", { exact: true })).toHaveCount(2);

    await page.goto(
      new URL(
        PAIDY_CHECKOUT_EPISODE_PATH,
        WEB_STOREFRONT_PAIDY_BASE_URL
      ).toString()
    );
    await expect(page.getByText("You cannot read this episode")).toBeVisible();
  });
});
