import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { signInAsAdmin } from "../src/admin";
import { applyScenarioSql, querySql, quoteSqlLiteral } from "../src/db";
import { fillField } from "../src/forms";
import {
  STORE_PURCHASES_ADMIN,
  STORE_PURCHASES_APP,
  STORE_PURCHASES_EPISODE,
  STORE_PURCHASES_READERS,
  STORE_PURCHASES_SCENARIO,
  STORE_PURCHASES_TENANT,
} from "../src/scenarios/store-purchases";
import { mintAccessToken } from "../src/session";
import {
  issueAppStoreKey,
  issueGooglePlayServiceAccount,
  makeAppStoreTransaction,
  makeGooglePlayPurchase,
  notifyAppStore,
  notifyGooglePlayVoided,
} from "../src/stores";
import { PUBLIC_API_BASE_URL, WEB_ADMIN_STORES_BASE_URL } from "../src/urls";

/**
 * Readers buying an episode in the app through the App Store and Google Play,
 * against the stack's stand-in for the stores. The tenant's admin stores the
 * keys the stand-in issued from the console and has the app sell through the
 * stores. Each reader then buys as the app does, against the public API: the
 * purchase is started, paid at the store, which hands the app what it signed
 * or the token of the purchase, and confirmed, which publira server verifies
 * by asking the store under the tenant's key before it records the purchase.
 * Last, each store reports a refund of that purchase to the URL the console
 * shows, and the purchase is refunded and revoked.
 */

/** Where each store notifies the tenant, as the console shows it. */
interface StoreAccounts {
  appStoreNotificationURL: string;
  googlePlayNotificationURL: string;
  serviceAccountEmail: string;
}

/**
 * Stores the tenant's App Store Connect API key and Google Play service
 * account key, each a new one the stand-in issued, and has the app sell
 * through the stores. The app can sell through a store only once one is
 * ready, which it is only once saved, so the route is saved after the keys.
 */
const sellThroughTheStores = async (page: Page): Promise<StoreAccounts> => {
  await signInAsAdmin(
    page,
    STORE_PURCHASES_ADMIN,
    "/integrations/payment",
    WEB_ADMIN_STORES_BASE_URL
  );

  const appStoreKey = await issueAppStoreKey();

  const serviceAccount =
    await issueGooglePlayServiceAccount(STORE_PURCHASES_APP);

  const appStore = page.getByRole("group", { exact: true, name: "App Store" });
  await appStore.getByRole("checkbox", { name: "Use the App Store" }).check();
  await fillField(appStore.getByLabel(/^Issuer ID/u), appStoreKey.issuerId);
  await fillField(appStore.getByLabel(/^Key ID/u), appStoreKey.keyId);
  await fillField(
    appStore.getByLabel("Or paste the contents"),
    appStoreKey.privateKey
  );

  const googlePlay = page.getByRole("group", {
    exact: true,
    name: "Google Play",
  });

  await googlePlay.getByRole("checkbox", { name: "Use Google Play" }).check();
  await fillField(
    googlePlay.getByLabel("Or paste the contents"),
    serviceAccount.keyFile
  );

  const save = page.getByRole("button", {
    name: "Save the in-app purchase settings",
  });

  await save.click();
  await expect(
    page.getByText("The in-app purchase settings were saved.")
  ).toBeVisible();

  await page.reload();
  await page
    .getByRole("radio", { exact: true, name: "In-app purchase" })
    .check();
  await save.click();
  await expect(
    page.getByText("The in-app purchase settings were saved.")
  ).toBeVisible();

  return {
    appStoreNotificationURL: await page
      .getByLabel("App Store Server Notifications URL")
      .inputValue(),
    googlePlayNotificationURL: await page
      .getByLabel("Google Play real-time developer notifications URL")
      .inputValue(),
    serviceAccountEmail: serviceAccount.clientEmail,
  };
};

/** Call `procedure` of the public PurchaseService as the reader `publicId`. */
const callPurchaseService = async <T, Body extends object = object>(
  publicId: string,
  procedure: "ConfirmStorePurchase" | "StartStorePurchase",
  body: Body
): Promise<T> => {
  const token = await mintAccessToken({
    audience: "public",
    subject: publicId,
    tenantId: STORE_PURCHASES_TENANT.id,
  });

  const response = await fetch(
    `${PUBLIC_API_BASE_URL}/publira.v1.PurchaseService/${procedure}`,
    {
      body: JSON.stringify({
        ...body,
        tenant: { tenantId: STORE_PURCHASES_TENANT.id },
      }),
      headers: {
        Authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      method: "POST",
    }
  );

  expect(response.status, await response.clone().text()).toBe(200);

  // SAFETY: each caller names the Connect JSON of the procedure's response.
  return (await response.json()) as T;
};

/**
 * Start buying the episode through `store` as the reader `publicId`, as the
 * app does before it opens the store's payment sheet, and answer the intent
 * the store's purchase has to carry and the product to buy.
 */
const startStorePurchase = (
  publicId: string,
  store: "IN_APP_PURCHASE_STORE_APP_STORE" | "IN_APP_PURCHASE_STORE_GOOGLE_PLAY"
) =>
  callPurchaseService<{ intentId: string; productId: string }>(
    publicId,
    "StartStorePurchase",
    { episodeId: STORE_PURCHASES_EPISODE.id, store }
  );

/** What the confirmed purchase is, as the app is answered it. */
interface ConfirmedPurchase {
  purchase: { episode?: { title?: string } };
}

/** The reader's purchases of the episode through `store`. */
const storePurchasesOf = (publicId: string, store: string) =>
  querySql(`
    SELECT
      p.price_at_purchase || ' ' || (p.refunded_at IS NOT NULL)
        || ' ' || (p.revoked_at IS NOT NULL)
    FROM purchases p
    JOIN users u ON u.id = p.user_id
    JOIN episodes e ON e.id = p.episode_id
    WHERE u.public_id = ${quoteSqlLiteral(publicId)}
      AND e.public_id = ${quoteSqlLiteral(STORE_PURCHASES_EPISODE.publicId)}
      AND p.store = ${quoteSqlLiteral(store)};
  `);

test.describe.configure({ mode: "serial" });

test.describe("web-storefront store purchases", () => {
  /** What `beforeAll` stored the tenant's store keys as. */
  let accounts: StoreAccounts | undefined;

  test.beforeAll(async ({ browser }) => {
    applyScenarioSql(STORE_PURCHASES_SCENARIO);

    const page = await browser.newPage();

    try {
      accounts = await sellThroughTheStores(page);
    } finally {
      await page.close();
    }
  });

  test.afterAll(() => {
    applyScenarioSql(STORE_PURCHASES_SCENARIO);
  });

  test("a reader buys the episode through the App Store, and the App Store's refund revokes it", async () => {
    if (!accounts) {
      throw new Error("the tenant sells through no store yet");
    }

    const reader = STORE_PURCHASES_READERS.appStore;

    const intent = await startStorePurchase(
      reader.publicId,
      "IN_APP_PURCHASE_STORE_APP_STORE"
    );

    expect(intent.productId).toBe(STORE_PURCHASES_EPISODE.productId);

    const transaction = await makeAppStoreTransaction({
      appAccountToken: intent.intentId,
      bundleId: STORE_PURCHASES_APP,
      productId: intent.productId,
    });

    const confirmed = await callPurchaseService<ConfirmedPurchase>(
      reader.publicId,
      "ConfirmStorePurchase",
      {
        locale: "en",
        store: "IN_APP_PURCHASE_STORE_APP_STORE",
        transaction: transaction.signedTransaction,
      }
    );

    expect(confirmed.purchase.episode?.title).toBe(
      STORE_PURCHASES_EPISODE.title
    );
    expect(storePurchasesOf(reader.publicId, "app_store")).toBe(
      "500 false false"
    );

    const delivered = await notifyAppStore({
      notificationType: "REFUND",
      transactionId: transaction.transactionId,
      url: accounts.appStoreNotificationURL,
    });

    expect(delivered.status, delivered.body).toBe(200);
    expect(storePurchasesOf(reader.publicId, "app_store")).toBe(
      "500 true true"
    );
  });

  test("a reader buys the episode through Google Play, and Google Play's voided purchase revokes it", async () => {
    if (!accounts) {
      throw new Error("the tenant sells through no store yet");
    }

    const reader = STORE_PURCHASES_READERS.googlePlay;

    const intent = await startStorePurchase(
      reader.publicId,
      "IN_APP_PURCHASE_STORE_GOOGLE_PLAY"
    );

    expect(intent.productId).toBe(STORE_PURCHASES_EPISODE.productId);

    const purchaseToken = await makeGooglePlayPurchase({
      obfuscatedExternalAccountId: intent.intentId,
      packageName: STORE_PURCHASES_APP,
      productId: intent.productId,
    });

    const confirmed = await callPurchaseService<ConfirmedPurchase>(
      reader.publicId,
      "ConfirmStorePurchase",
      {
        locale: "en",
        productId: intent.productId,
        store: "IN_APP_PURCHASE_STORE_GOOGLE_PLAY",
        transaction: purchaseToken,
      }
    );

    expect(confirmed.purchase.episode?.title).toBe(
      STORE_PURCHASES_EPISODE.title
    );
    expect(storePurchasesOf(reader.publicId, "google_play")).toBe(
      "500 false false"
    );

    const delivered = await notifyGooglePlayVoided({
      purchaseToken,
      serviceAccountEmail: accounts.serviceAccountEmail,
      url: accounts.googlePlayNotificationURL,
    });

    expect(delivered.status, delivered.body).toBe(200);
    expect(storePurchasesOf(reader.publicId, "google_play")).toBe(
      "500 true true"
    );
  });
});
