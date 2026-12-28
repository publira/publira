import { randomUUID } from "node:crypto";

import { expect } from "@playwright/test";
import type { Page } from "@playwright/test";

import { signInAsAdmin } from "./admin";
import { quoteSqlLiteral, runSql } from "./db";
import { fillField } from "./forms";
import { revalidateStorefrontTags, tenantSiteTag } from "./revalidate";
import { registerStripeWebhook } from "./stripe";

/**
 * Adds PAY.JP beside the provider a tenant already takes payments through,
 * signed in as `admin` on the console at `adminBaseUrl`, and puts it first
 * among the tenant's providers, which is the one a checkout starts on until
 * the reader chooses another.
 *
 * Its keys are made up and registered with no webhook at the stack's PAY.JP
 * stand-in: they make it a provider the site offers, and no checkout is ever
 * started through it. It is put first so that a checkout that reaches the
 * other provider's page is one the reader chose, not the one the site starts
 * on.
 *
 * Nothing on a screen changes the order the providers were added in, so the
 * order is written to Postgres, and the storefront's read of the tenant, which
 * lists them, is dropped after it.
 */
export const takePaymentsThroughPayjpFirst = async (
  page: Page,
  admin: { email: string; password: string },
  adminBaseUrl: string,
  tenant: { id: string; publicId: string }
): Promise<void> => {
  await signInAsAdmin(page, admin, "/integrations/payment", adminBaseUrl);

  const form = page.getByRole("region", {
    exact: true,
    name: "Add a provider",
  });

  const provider = form.getByRole("combobox", { name: "Payment provider" });
  await provider.click();
  await page.getByRole("option", { name: "PAY.JP" }).click();
  await expect(provider).toContainText("PAY.JP");

  await form.getByRole("checkbox", { name: "Enable payments" }).click();
  const suffix = randomUUID().replaceAll("-", "");
  await fillField(form.getByLabel(/^Secret key/u), `sk_test_${suffix}`);
  await fillField(form.getByLabel(/^Webhook token/u), `whook_${suffix}`);
  await form.getByRole("button", { exact: true, name: "Add provider" }).click();
  await expect(page.getByText("PAY.JP was added.")).toBeVisible();

  runSql(`
    UPDATE tenant_payment_providers p
    SET created_at = first.created_at - INTERVAL '1 second'
    FROM (
      SELECT MIN(created_at) AS created_at
      FROM tenant_payment_providers
      WHERE tenant_id = (SELECT id FROM tenants WHERE public_id = ${quoteSqlLiteral(tenant.publicId)})
    ) AS first
    WHERE p.provider = 'payjp'
      AND p.tenant_id = (SELECT id FROM tenants WHERE public_id = ${quoteSqlLiteral(tenant.publicId)});
  `);
  await revalidateStorefrontTags([tenantSiteTag(tenant.id)]);
};

/**
 * The URL the console shows for registering with `sender`, a payment provider
 * or a store by the last segment of its webhook path, read off the screen the
 * way an administrator copies it.
 */
export const shownWebhookUrl = async (
  page: Page,
  sender: string
): Promise<string> =>
  (await page
    .getByText(new RegExp(`/api/v1/webhook/payment/${sender}$`, "u"))
    .textContent()) ?? "";

/**
 * Takes a tenant's payments through Stripe from **Payment settings** of the
 * console at `adminBaseUrl`, and answers the secret key it stored. `admin` is
 * signed in first; left out, the page is one already signed in there.
 *
 * The webhook URL the console shows is registered with the stack's stand-in
 * for Stripe under that key, on `webhookApiVersion` or the stand-in's default,
 * as an operator registers it in Stripe's dashboard. A spec no event has to
 * reach passes `registerWebhook: false`, and a made-up signing secret is
 * stored.
 *
 * The key is a new one each run, an account of its own: the stand-in answers a
 * checkout or a refund asked for again under the same key with what it made
 * the first time, as Stripe answers a repeated idempotency key, and a run that
 * starts over has seeded the tenant again without it. It is a test-mode key
 * unless `liveMode` is set, which makes the purchases sales the royalties
 * count.
 */
export const takePaymentsThroughStripe = async (
  page: Page,
  adminBaseUrl: string,
  {
    admin,
    liveMode = false,
    registerWebhook = true,
    webhookApiVersion,
  }: {
    admin?: { email: string; password: string };
    liveMode?: boolean;
    registerWebhook?: boolean;
    webhookApiVersion?: string;
  } = {}
): Promise<string> => {
  const path = "/integrations/payment";
  await (admin
    ? signInAsAdmin(page, admin, path, adminBaseUrl)
    : page.goto(new URL(path, adminBaseUrl).toString()));

  const provider = page.getByRole("combobox", { name: "Payment provider" });
  await provider.click();
  await page.getByRole("option", { name: "Stripe" }).click();
  await expect(provider).toContainText("Stripe");

  await page.getByRole("checkbox", { name: "Enable payments" }).click();
  const secretKey = `sk_${liveMode ? "live" : "test"}_${randomUUID().replaceAll("-", "")}`;
  await fillField(page.getByLabel(/^Secret key/u), secretKey);

  const webhookSecret = registerWebhook
    ? await registerStripeWebhook(
        secretKey,
        await shownWebhookUrl(page, "stripe"),
        { apiVersion: webhookApiVersion }
      )
    : "whsec_placeholder";

  await fillField(page.getByLabel(/^Webhook signing secret/u), webhookSecret);
  await page.getByRole("button", { exact: true, name: "Add provider" }).click();
  await expect(page.getByText("Stripe was added.")).toBeVisible();

  return secretKey;
};
