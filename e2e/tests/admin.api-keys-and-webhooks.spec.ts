import { randomUUID } from "node:crypto";

import type { Locator, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import { signInAsAdmin } from "../src/admin";
import { uniqueCommentBody } from "../src/comments";
import { applyScenarioSql, runSql } from "../src/db";
import { fillField } from "../src/forms";
import { noisePng } from "../src/page-archive";
import {
  nudgeScheduledEpisodeReady,
  waitUntilEpisodePublishedInDb,
} from "../src/publish";
import { SEED_TENANT_ID } from "../src/scenarios/auth";
import { SEED_TENANT } from "../src/scenarios/multi-tenant";
import {
  WEBHOOKS_ADMIN,
  WEBHOOKS_EDITOR,
  WEBHOOKS_READER,
  WEBHOOKS_SCENARIO,
} from "../src/scenarios/webhooks";
import { serverActionAnswered } from "../src/server-action";
import { mintAccessToken } from "../src/session";
import {
  adminUrl,
  PUBLIC_API_BASE_URL,
  WEB_ADMIN_WEBHOOKS_BASE_URL,
} from "../src/urls";
import {
  setWebhookReceiverSecret,
  webhookReceiverDeliveries,
  webhookReceiverEndpoint,
} from "../src/webhook-receiver";

/**
 * A tenant administrator handing the tenant's own systems an API key and a
 * webhook endpoint.
 *
 * The worker the stack runs dials a public address and the receiver's alone,
 * `127.0.0.1`, so {@link ENDPOINT_URL} is on another loopback address: the
 * worker gives each delivery to it up at once, which is the dead delivery
 * **Resend** is offered on.
 */

const PAGE_PATH = "/integrations/api-keys-and-webhooks";
const TITLE = "API keys and webhooks";

/** The tenant of `800_webhooks.sql`, by the ID the admin API names it by. */
const TENANT_UUID = "018f1ac0-0001-7000-8000-000000000001";

const ENDPOINT_URL = "https://127.0.0.2:9/publira-e2e";

/** Apart for each run, since the receiver keeps what it was sent. */
const RECEIVER_NAME = randomUUID();
const RECEIVER_URL = webhookReceiverEndpoint(RECEIVER_NAME);

const KEY_PATTERN = /^pbk_[a-z2-7]{12}_\S+$/u;

/** More keys than the console asks for in one page. */
const OLDER_KEY_COUNT = 21;
const SECRET_PATTERN = /^whsec_[a-z2-7]+$/u;

const openPage = async (page: Page): Promise<void> => {
  await page.goto(adminUrl(PAGE_PATH, WEB_ADMIN_WEBHOOKS_BASE_URL));
  await expect(
    page.getByRole("heading", { exact: true, level: 1, name: TITLE })
  ).toBeVisible();
};

const section = (page: Page, heading: string) =>
  page
    .getByRole("main")
    .locator("section")
    .filter({
      has: page.getByRole("heading", { exact: true, level: 2, name: heading }),
    })
    .last();

/** The form that adds an endpoint, below the ones already saved. */
const addEndpointForm = (page: Page) =>
  section(page, "Webhook endpoints")
    .locator("form")
    .filter({
      has: page.getByRole("heading", {
        exact: true,
        level: 3,
        name: "Add an endpoint",
      }),
    });

/** The part of the screen that holds one saved endpoint, named by its URL. */
const endpointRegion = (page: Page, url: string) =>
  page.getByRole("region", { exact: true, name: url });

/** The text a locator holds, trimmed; empty when it holds none. */
const textOf = async (locator: Locator): Promise<string> =>
  ((await locator.textContent()) ?? "").trim();

/** What the admin API answers `procedure` for the tenant with `key`. */
/**
 * A Connect JSON request body: string fields, and lists of messages whose
 * fields are strings, as the uploads' bytes travel in base64.
 */
type AdminApiBody = Readonly<
  Record<string, string | readonly Readonly<Record<string, string>>[]>
>;

const callAdminApi = (
  key: string,
  procedure: string,
  body: AdminApiBody = {},
  tenantId = TENANT_UUID
): Promise<Response> =>
  fetch(`${PUBLIC_API_BASE_URL}/publira.admin.v1.${procedure}`, {
    body: JSON.stringify({ ...body, tenant: { tenantId } }),
    headers: {
      Authorization: `Bearer ${key}`,
      "content-type": "application/json",
    },
    method: "POST",
  });

/** The status the admin API answers `procedure` for the tenant with `key`. */
const adminApiStatus = async (
  key: string,
  procedure: string,
  body: Readonly<Record<string, string>> = {}
): Promise<number> => {
  const response = await callAdminApi(key, procedure, body);

  return response.status;
};

/** The body the admin API answers `procedure` with, failing on any refusal. */
const adminApiJson = async <T>(
  key: string,
  procedure: string,
  body: AdminApiBody
): Promise<T> => {
  const response = await callAdminApi(key, procedure, body);

  expect(response.status, await response.clone().text()).toBe(200);

  // SAFETY: the Connect JSON body of `procedure`'s response message, which
  // the caller names.
  return (await response.json()) as T;
};

/** The episode a `CreateEpisode` answer carries, as far as the suite reads it. */
interface CreatedEpisode {
  episode: { id: string; publicId: string; status: string };
}

/**
 * Creates an episode with one page through the admin API and publishes it at
 * once with a time that has passed. An episode is never published while it
 * has no pages, so a time given on creation would only schedule it.
 */
const publishEpisodeWithKey = async (
  key: string,
  seriesId: string,
  title: string
): Promise<CreatedEpisode> => {
  const created = await adminApiJson<CreatedEpisode>(
    key,
    "AdminSeriesService/CreateEpisode",
    { seriesId, title }
  );

  await addPageWithKey(key, created.episode.id);

  return adminApiJson<CreatedEpisode>(
    key,
    "AdminSeriesService/UpdateEpisodePublishSchedule",
    { episodeId: created.episode.id, scheduledAt: "2000-01-01T00:00:00Z" }
  );
};

/** Uploads one page image to the episode through the admin API. */
const addPageWithKey = async (
  key: string,
  episodeId: string
): Promise<void> => {
  await adminApiJson(key, "AdminSeriesService/UploadEpisodeImages", {
    episodeId,
    images: [
      {
        contentType: "image/png",
        data: noisePng(240, 320).toString("base64"),
        filename: "page-1.png",
      },
    ],
  });
};

/** Whether the admin API answers `ListLabels` for the tenant with `key`. */
const listLabelsWith = (key: string): Promise<number> =>
  adminApiStatus(key, "AdminLabelService/ListLabels");

/** Reads the audit log until an entry for `action` appears. */
const expectAuditEntry = async (page: Page, action: string): Promise<void> => {
  const entry = page.getByRole("row").filter({ hasText: action });

  // The entry is written by the audit log's asynchronous recorder.
  await expect(async () => {
    await page.goto(adminUrl("/audit-logs", WEB_ADMIN_WEBHOOKS_BASE_URL));
    await expect(entry.first()).toBeVisible({ timeout: 5000 });
  }).toPass({ timeout: 30_000 });
  await expect(entry.first()).toContainText(WEBHOOKS_ADMIN.name);
};

test.describe.configure({ mode: "serial" });

test.beforeAll(() => {
  applyScenarioSql(WEBHOOKS_SCENARIO);
});

test.afterAll(() => {
  applyScenarioSql(WEBHOOKS_SCENARIO);
});

test.describe("API keys and webhooks", () => {
  // What a role is refused when it sends a write it is not offered is
  // `admin.tenant-roles.spec.ts`.
  test("an editor is not shown the page", async ({ page }) => {
    await signInAsAdmin(
      page,
      WEBHOOKS_EDITOR,
      "/",
      WEB_ADMIN_WEBHOOKS_BASE_URL
    );

    await page.goto(adminUrl(PAGE_PATH, WEB_ADMIN_WEBHOOKS_BASE_URL));
    await expect(
      page.getByRole("heading", { name: "Page not found" })
    ).toBeVisible();
  });

  test.describe("as an administrator", () => {
    test.beforeEach(async ({ page }) => {
      await signInAsAdmin(
        page,
        WEBHOOKS_ADMIN,
        PAGE_PATH,
        WEB_ADMIN_WEBHOOKS_BASE_URL
      );
    });

    test("creates a key that is shown once, and revokes it", async ({
      page,
    }) => {
      await openPage(page);
      const keys = section(page, "API keys");

      // A request made with the key names the tenant by the ID shown here.
      await expect(keys.getByText(TENANT_UUID, { exact: true })).toBeVisible();

      await fillField(keys.getByLabel("Name"), "Warehouse");
      await keys
        .getByRole("checkbox", { exact: true, name: "Catalog" })
        .check();
      await keys.getByRole("button", { name: "Create API key" }).click();

      await expect(keys.getByText("The API key was created.")).toBeVisible();
      await expect(keys.getByText("Your new API key")).toBeVisible();

      const key = await textOf(keys.getByText(KEY_PATTERN));

      expect(key).toMatch(KEY_PATTERN);
      const prefix = key.slice(0, "pbk_".length + 12);

      // The key reads what its scope admits.
      expect(await listLabelsWith(key)).toBe(200);

      // Reloading shows its start and nothing more.
      await page.reload();
      const row = keys.getByRole("row").filter({ hasText: "Warehouse" });
      await expect(row).toContainText(prefix);
      await expect(row).toContainText("Catalog");
      await expect(row).toContainText("Active");
      expect(await page.content()).not.toContain(key);

      await row.getByRole("button", { name: "Revoke Warehouse" }).click();
      await page
        .getByRole("alertdialog")
        .getByRole("button", { name: "Revoke the key" })
        .click();

      await expect(row).toContainText("Revoked");
      await expect(
        row.getByRole("button", { name: "Revoke Warehouse" })
      ).toHaveCount(0);
      expect(await listLabelsWith(key)).toBe(401);

      await expectAuditEntry(page, "API key revoked");
    });

    test("refuses a key that names another tenant", async ({ page }) => {
      await openPage(page);
      const keys = section(page, "API keys");

      await fillField(keys.getByLabel("Name"), "Partner system");
      await keys
        .getByRole("checkbox", { exact: true, name: "Catalog" })
        .check();
      await keys.getByRole("button", { name: "Create API key" }).click();
      await expect(keys.getByText("Your new API key")).toBeVisible();

      const key = await textOf(keys.getByText(KEY_PATTERN));

      // The key opens its own tenant, and the same request naming the seed
      // tenant is answered as if the key did not exist.
      expect(await listLabelsWith(key)).toBe(200);

      const response = await callAdminApi(
        key,
        "AdminLabelService/ListLabels",
        {},
        SEED_TENANT_ID
      );

      const answer = await response.text();

      expect(response.status, answer).toBe(401);
      expect(answer).not.toContain(SEED_TENANT.labelName);
    });

    test("creates a key that writes the catalog, which the audit log names", async ({
      page,
    }) => {
      await openPage(page);
      const keys = section(page, "API keys");

      await fillField(keys.getByLabel("Name"), "Editorial system");
      await keys
        .getByRole("checkbox", { exact: true, name: "Catalog changes" })
        .check();
      await keys.getByRole("button", { name: "Create API key" }).click();
      await expect(keys.getByText("Your new API key")).toBeVisible();

      const key = await textOf(keys.getByText(KEY_PATTERN));
      const prefix = key.slice(0, "pbk_".length + 12);

      // A write is what the scope admits, and a read is not.
      expect(
        await adminApiStatus(key, "AdminSeriesService/CreateSeries", {
          title: "Written by the editorial system",
        })
      ).toBe(200);
      expect(await listLabelsWith(key)).toBe(403);

      const entry = page
        .getByRole("row")
        .filter({ hasText: "Series created" })
        .filter({ hasText: "Editorial system" });

      // The entry is written by the audit log's asynchronous recorder.
      await expect(async () => {
        await page.goto(adminUrl("/audit-logs", WEB_ADMIN_WEBHOOKS_BASE_URL));
        await expect(entry.first()).toBeVisible({ timeout: 5000 });
      }).toPass({ timeout: 30_000 });
      await expect(entry.first()).toContainText(`${prefix} / API key`);
    });

    test("refuses a key with no scope on the form", async ({ page }) => {
      await openPage(page);
      const keys = section(page, "API keys");

      await fillField(keys.getByLabel("Name"), "No scope");
      await keys.getByRole("button", { name: "Create API key" }).click();

      await expect(keys.getByText("Choose at least one scope.")).toBeVisible();
      await expect(keys.getByText("Your new API key")).toHaveCount(0);
    });

    test("refuses an http URL on the form", async ({ page }) => {
      await openPage(page);
      const form = addEndpointForm(page);

      await fillField(
        form.getByLabel("URL"),
        "http://hooks.example.com/publira"
      );
      await form.getByRole("checkbox", { name: "Purchase completed" }).check();
      await form.getByRole("button", { name: "Add the endpoint" }).click();

      await expect(
        form.getByText(
          "Enter an https URL with a host name, and without a user name, a password, or a fragment."
        )
      ).toBeVisible();
      await expect(
        endpointRegion(page, "http://hooks.example.com/publira")
      ).toHaveCount(0);
    });

    test("saves an endpoint with two events, sends it a test event, and resends it once it is dead", async ({
      page,
    }) => {
      await openPage(page);
      const form = addEndpointForm(page);

      await fillField(form.getByLabel("URL"), ENDPOINT_URL);
      await form.getByRole("checkbox", { name: "Purchase completed" }).check();
      await form.getByRole("checkbox", { name: "Reader signed up" }).check();
      await form.getByRole("button", { name: "Add the endpoint" }).click();

      await expect(form.getByText("The endpoint was added.")).toBeVisible();
      await expect(
        form.getByText("The endpoint's signing secret")
      ).toBeVisible();

      const secret = await textOf(form.getByText(SECRET_PATTERN));

      expect(secret).toMatch(SECRET_PATTERN);

      const endpoint = endpointRegion(page, ENDPOINT_URL);
      await expect(endpoint).toBeVisible();
      await expect(
        endpoint.getByRole("checkbox", { name: "Purchase completed" })
      ).toBeChecked();
      await expect(
        endpoint.getByRole("checkbox", { name: "Reader signed up" })
      ).toBeChecked();
      await expect(
        endpoint.getByRole("checkbox", { name: "Purchase refunded" })
      ).not.toBeChecked();

      // Reloading shows the secret's hint and never the secret.
      await page.reload();
      await expect(endpoint).toContainText(`whsec_••••••••${secret.slice(-4)}`);
      expect(await page.content()).not.toContain(secret);

      await endpoint.getByRole("button", { name: "Send test event" }).click();
      await expect(
        endpoint.getByText(
          "A test event was queued. It is listed under Deliveries."
        )
      ).toBeVisible();

      // The worker gives the delivery up on its first attempt, since the
      // endpoint is on a loopback address it was not told to allow.
      const deliveries = section(page, "Deliveries");

      const testDelivery = deliveries
        .getByRole("row")
        .filter({ hasText: "Test event" });

      await expect(async () => {
        await page.goto(
          adminUrl(`${PAGE_PATH}?status=dead`, WEB_ADMIN_WEBHOOKS_BASE_URL)
        );
        await expect(testDelivery).toHaveCount(1, { timeout: 3000 });
      }).toPass({ timeout: 60_000 });
      await expect(
        deliveries.getByRole("link", { name: "Dead" })
      ).toHaveAttribute("aria-current", "page");
      await expect(testDelivery).toContainText(ENDPOINT_URL);
      await expect(testDelivery).toContainText("Dead");
      await expect(testDelivery.getByRole("cell").nth(3)).toHaveText("1");

      // The row leaves Dead while the resend is owed and takes the form's
      // message with it, so nothing on screen says the resend was recorded.
      const resent = serverActionAnswered(page);
      await testDelivery.getByRole("button", { name: /^Resend /u }).click();
      await resent;

      // The list itself is what reports the resend: another attempt on the
      // same delivery, given up again.
      await expect(async () => {
        await page.reload();
        await expect(testDelivery.getByRole("cell").nth(3)).toHaveText("2", {
          timeout: 3000,
        });
      }).toPass({ timeout: 60_000 });
      await expect(testDelivery).toContainText("Dead");

      await expectAuditEntry(page, "Webhook delivery resent");
    });

    test("rotates an endpoint's secret and shows the new one once", async ({
      page,
    }) => {
      await openPage(page);
      const endpoint = endpointRegion(page, ENDPOINT_URL);
      const hint = await textOf(endpoint.getByText(/^whsec_•+/u));

      await endpoint.getByRole("button", { name: "Rotate secret" }).click();
      await page
        .getByRole("alertdialog")
        .getByRole("button", { name: "Rotate the secret" })
        .click();

      await expect(endpoint.getByText("The new signing secret")).toBeVisible();

      const secret = await textOf(endpoint.getByText(SECRET_PATTERN));

      expect(secret).toMatch(SECRET_PATTERN);
      await expect(endpoint).toContainText(`whsec_••••••••${secret.slice(-4)}`);
      expect(await textOf(endpoint.getByText(/^whsec_•+/u))).not.toBe(hint);
    });

    test("deletes an endpoint with its deliveries", async ({ page }) => {
      await openPage(page);
      const endpoint = endpointRegion(page, ENDPOINT_URL);

      await endpoint.getByRole("button", { name: "Delete" }).click();
      await page
        .getByRole("alertdialog")
        .getByRole("button", { name: "Delete the endpoint" })
        .click();

      await expect(endpoint).toHaveCount(0);
      await expect(
        section(page, "Deliveries").getByRole("row").filter({
          hasText: ENDPOINT_URL,
        })
      ).toHaveCount(0);
    });

    test("delivers a test event to a receiver, which verifies its signature", async ({
      page,
    }) => {
      await openPage(page);
      const form = addEndpointForm(page);

      await fillField(form.getByLabel("URL"), RECEIVER_URL);
      await form.getByRole("checkbox", { name: "Purchase completed" }).check();
      await form.getByRole("checkbox", { name: "Reader signed up" }).check();
      await form.getByRole("button", { name: "Add the endpoint" }).click();

      await expect(form.getByText("The endpoint was added.")).toBeVisible();
      await setWebhookReceiverSecret(
        RECEIVER_NAME,
        await textOf(form.getByText(SECRET_PATTERN))
      );

      await endpointRegion(page, RECEIVER_URL)
        .getByRole("button", { name: "Send test event" })
        .click();
      await expect(
        endpointRegion(page, RECEIVER_URL).getByText(
          "A test event was queued. It is listed under Deliveries."
        )
      ).toBeVisible();

      const testDelivery = section(page, "Deliveries")
        .getByRole("row")
        .filter({ hasText: "Test event" });

      await expect(async () => {
        await page.reload();
        await expect(testDelivery).toContainText("Delivered", {
          timeout: 3000,
        });
      }).toPass({ timeout: 60_000 });
      await expect(testDelivery).toContainText(RECEIVER_URL);
      await expect(testDelivery.getByRole("cell").nth(3)).toHaveText("1");

      const received = await webhookReceiverDeliveries(RECEIVER_NAME);

      expect(received).toHaveLength(1);
      expect(received[0]).toMatchObject({
        body: { type: "webhook.test" },
        event: "webhook.test",
        verified: true,
      });
    });

    test("announces an episode published at once and one whose time passes to a receiver", async ({
      page,
    }) => {
      const receiverName = randomUUID();
      const receiverUrl = webhookReceiverEndpoint(receiverName);

      await openPage(page);
      const keys = section(page, "API keys");

      await fillField(keys.getByLabel("Name"), "Publishing system");
      await keys
        .getByRole("checkbox", { exact: true, name: "Catalog changes" })
        .check();
      await keys.getByRole("button", { name: "Create API key" }).click();
      await expect(keys.getByText("Your new API key")).toBeVisible();

      const key = await textOf(keys.getByText(KEY_PATTERN));
      const form = addEndpointForm(page);

      await fillField(form.getByLabel("URL"), receiverUrl);
      await form.getByRole("checkbox", { name: "Episode published" }).check();
      await form.getByRole("button", { name: "Add the endpoint" }).click();
      await expect(form.getByText("The endpoint was added.")).toBeVisible();
      await setWebhookReceiverSecret(
        receiverName,
        await textOf(form.getByText(SECRET_PATTERN))
      );

      const { series } = await adminApiJson<{ series: { id: string } }>(
        key,
        "AdminSeriesService/CreateSeries",
        { title: "Announced series" }
      );

      // A time that has already passed publishes an episode with pages at
      // once.
      const atOnce = await publishEpisodeWithKey(
        key,
        series.id,
        "Published at once"
      );

      expect(atOnce.episode.status).toBe("published");

      // One saved for later is published by the scheduled publication job once
      // its time is moved into the past.
      const scheduled = await adminApiJson<CreatedEpisode>(
        key,
        "AdminSeriesService/CreateEpisode",
        {
          scheduledAt: "2999-01-01T00:00:00Z",
          seriesId: series.id,
          title: "Published on schedule",
        }
      );

      expect(scheduled.episode.status).toBe("scheduled");
      await addPageWithKey(key, scheduled.episode.id);
      nudgeScheduledEpisodeReady(scheduled.episode.publicId);
      await waitUntilEpisodePublishedInDb(scheduled.episode.publicId);

      await expect
        .poll(
          async () => {
            const deliveries = await webhookReceiverDeliveries(receiverName);

            return deliveries.length;
          },
          { timeout: 60_000 }
        )
        .toBe(2);
      const received = await webhookReceiverDeliveries(receiverName);

      expect(
        received.map(({ body, event, verified }) => ({
          episode: body.data.episode_public_id,
          title: body.data.title,
          event,
          verified,
        }))
      ).toEqual(
        expect.arrayContaining([
          {
            episode: atOnce.episode.publicId,
            event: "episode.published",
            title: "Published at once",
            verified: true,
          },
          {
            episode: scheduled.episode.publicId,
            event: "episode.published",
            title: "Published on schedule",
            verified: true,
          },
        ])
      );

      const announced = section(page, "Deliveries")
        .getByRole("row")
        .filter({ hasText: "Episode published" })
        .filter({ hasText: receiverUrl });

      await expect(async () => {
        await page.reload();
        await expect(announced).toHaveCount(2, { timeout: 3000 });
        await expect(announced.filter({ hasText: "Delivered" })).toHaveCount(
          2,
          { timeout: 3000 }
        );
      }).toPass({ timeout: 60_000 });
    });

    test("announces an episode taken off the site and each episode of a hidden series to a receiver", async ({
      page,
    }) => {
      const receiverName = randomUUID();
      const receiverUrl = webhookReceiverEndpoint(receiverName);

      await openPage(page);
      const keys = section(page, "API keys");

      await fillField(keys.getByLabel("Name"), "Withdrawing system");
      await keys
        .getByRole("checkbox", { exact: true, name: "Catalog changes" })
        .check();
      await keys.getByRole("button", { name: "Create API key" }).click();
      await expect(keys.getByText("Your new API key")).toBeVisible();

      const key = await textOf(keys.getByText(KEY_PATTERN));
      const form = addEndpointForm(page);

      await fillField(form.getByLabel("URL"), receiverUrl);
      await form.getByRole("checkbox", { name: "Episode unpublished" }).check();
      await form.getByRole("button", { name: "Add the endpoint" }).click();
      await expect(form.getByText("The endpoint was added.")).toBeVisible();
      await setWebhookReceiverSecret(
        receiverName,
        await textOf(form.getByText(SECRET_PATTERN))
      );

      const { series } = await adminApiJson<{ series: { id: string } }>(
        key,
        "AdminSeriesService/CreateSeries",
        { publishedAt: "2000-01-01T00:00:00Z", title: "Withdrawn series" }
      );

      const publish = (title: string): Promise<CreatedEpisode> =>
        publishEpisodeWithKey(key, series.id, title);

      const draftAgain = await publish("Taken back to a draft");
      const hidden = await publish("Hidden with its series");

      // Emptying the episode's time takes it back to a draft.
      await adminApiJson(
        key,
        "AdminSeriesService/UpdateEpisodePublishSchedule",
        {
          episodeId: draftAgain.episode.id,
          scheduledAt: "",
        }
      );
      // Saving the series without a publication date hides it, and the
      // episode still published in it with it.
      await adminApiJson(key, "AdminSeriesService/UpdateSeries", {
        seriesId: series.id,
        title: "Withdrawn series",
      });

      await expect
        .poll(
          async () => {
            const deliveries = await webhookReceiverDeliveries(receiverName);

            return deliveries.length;
          },
          { timeout: 60_000 }
        )
        .toBe(2);
      const received = await webhookReceiverDeliveries(receiverName);

      expect(
        received.map(({ body, event, verified }) => ({
          event,
          verified,
          episode: body.data.episode_public_id,
          withdrawn: body.data.withdrawn,
        }))
      ).toEqual(
        expect.arrayContaining([
          {
            episode: draftAgain.episode.publicId,
            event: "episode.unpublished",
            verified: true,
            withdrawn: "episode",
          },
          {
            episode: hidden.episode.publicId,
            event: "episode.unpublished",
            verified: true,
            withdrawn: "series",
          },
        ])
      );

      const withdrawn = section(page, "Deliveries")
        .getByRole("row")
        .filter({ hasText: "Episode unpublished" })
        .filter({ hasText: receiverUrl });

      await expect(async () => {
        await page.reload();
        await expect(withdrawn).toHaveCount(2, { timeout: 3000 });
        await expect(withdrawn.filter({ hasText: "Delivered" })).toHaveCount(
          2,
          { timeout: 3000 }
        );
      }).toPass({ timeout: 60_000 });
    });

    test("announces a reader's comment posted at once and one approved to a receiver", async ({
      page,
    }) => {
      const receiverName = randomUUID();
      const receiverUrl = webhookReceiverEndpoint(receiverName);

      await openPage(page);
      const keys = section(page, "API keys");

      await fillField(keys.getByLabel("Name"), "Commenting system");
      await keys
        .getByRole("checkbox", { exact: true, name: "Catalog changes" })
        .check();
      await keys.getByRole("button", { name: "Create API key" }).click();
      await expect(keys.getByText("Your new API key")).toBeVisible();

      const key = await textOf(keys.getByText(KEY_PATTERN));
      const form = addEndpointForm(page);

      await fillField(form.getByLabel("URL"), receiverUrl);
      await form.getByRole("checkbox", { name: "Comment posted" }).check();
      await form.getByRole("button", { name: "Add the endpoint" }).click();
      await expect(form.getByText("The endpoint was added.")).toBeVisible();
      await setWebhookReceiverSecret(
        receiverName,
        await textOf(form.getByText(SECRET_PATTERN))
      );

      const commentedEpisode = async (
        commentMode: string
      ): Promise<CreatedEpisode> => {
        const { series } = await adminApiJson<{ series: { id: string } }>(
          key,
          "AdminSeriesService/CreateSeries",
          {
            commentMode,
            publishedAt: "2000-01-01T00:00:00Z",
            title: `Commented series ${commentMode}`,
          }
        );

        return publishEpisodeWithKey(key, series.id, "Commented episode");
      };

      const immediate = await commentedEpisode("COMMENT_MODE_IMMEDIATE");
      const approved = await commentedEpisode("COMMENT_MODE_APPROVAL_REQUIRED");

      const readerToken = await mintAccessToken({
        audience: "public",
        subject: WEBHOOKS_READER.publicId,
        tenantId: TENANT_UUID,
      });

      const postComment = async (
        episode: CreatedEpisode,
        body: string
      ): Promise<string> => {
        const response = await fetch(
          `${PUBLIC_API_BASE_URL}/publira.v1.CommentService/PostEpisodeComment`,
          {
            body: JSON.stringify({
              body,
              episodeId: episode.episode.id,
              tenant: { tenantId: TENANT_UUID },
            }),
            headers: {
              Authorization: `Bearer ${readerToken}`,
              "content-type": "application/json",
            },
            method: "POST",
          }
        );

        expect(response.status, await response.clone().text()).toBe(200);

        // SAFETY: the Connect JSON body of PostEpisodeCommentResponse.
        const { comment } = (await response.json()) as {
          comment: { publicId: string };
        };

        return comment.publicId;
      };

      const immediateBody = uniqueCommentBody("Shown at once");
      const approvedBody = uniqueCommentBody("Shown once approved");
      const immediateComment = await postComment(immediate, immediateBody);
      const approvedComment = await postComment(approved, approvedBody);

      // The comment waiting for approval is owed nothing until a moderator
      // approves it under Comments.
      await page.goto(adminUrl("/comments", WEB_ADMIN_WEBHOOKS_BASE_URL));
      await page
        .getByRole("row")
        .filter({ hasText: approvedBody })
        .getByRole("button", { exact: true, name: "Approve" })
        .click();
      await expect(page.getByText("The comment was published.")).toBeVisible();

      await expect
        .poll(
          async () => {
            const deliveries = await webhookReceiverDeliveries(receiverName);

            return deliveries.length;
          },
          { timeout: 60_000 }
        )
        .toBe(2);
      const received = await webhookReceiverDeliveries(receiverName);

      expect(
        received.map(({ body, event, verified }) => ({
          author: body.data.author_name,
          comment: body.data.comment_public_id,
          episode: body.data.episode_public_id,
          event,
          verified,
        }))
      ).toEqual(
        expect.arrayContaining([
          {
            author: WEBHOOKS_READER.name,
            comment: immediateComment,
            episode: immediate.episode.publicId,
            event: "comment.posted",
            verified: true,
          },
          {
            author: WEBHOOKS_READER.name,
            comment: approvedComment,
            episode: approved.episode.publicId,
            event: "comment.posted",
            verified: true,
          },
        ])
      );

      await openPage(page);

      const posted = section(page, "Deliveries")
        .getByRole("row")
        .filter({ hasText: "Comment posted" })
        .filter({ hasText: receiverUrl });

      await expect(async () => {
        await page.reload();
        await expect(posted).toHaveCount(2, { timeout: 3000 });
        await expect(posted.filter({ hasText: "Delivered" })).toHaveCount(2, {
          timeout: 3000,
        });
      }).toPass({ timeout: 60_000 });
    });

    test("announces a message a reader sends through the contact form to a receiver", async ({
      page,
    }) => {
      const receiverName = randomUUID();
      const receiverUrl = webhookReceiverEndpoint(receiverName);

      await openPage(page);
      const form = addEndpointForm(page);

      await fillField(form.getByLabel("URL"), receiverUrl);
      await form
        .getByRole("checkbox", { name: "Contact message received" })
        .check();
      await form.getByRole("button", { name: "Add the endpoint" }).click();
      await expect(form.getByText("The endpoint was added.")).toBeVisible();
      await setWebhookReceiverSecret(
        receiverName,
        await textOf(form.getByText(SECRET_PATTERN))
      );

      const readerToken = await mintAccessToken({
        audience: "public",
        subject: WEBHOOKS_READER.publicId,
        tenantId: TENANT_UUID,
      });

      const subject = `Webhook ${randomUUID()}`;

      const response = await fetch(
        `${PUBLIC_API_BASE_URL}/publira.v1.ContactService/SubmitContactMessage`,
        {
          body: JSON.stringify({
            subject,
            body: "Episode 3 is still locked after I bought it.",
            replyToEmail: WEBHOOKS_READER.email,
            tenant: { tenantId: TENANT_UUID },
          }),
          headers: {
            Authorization: `Bearer ${readerToken}`,
            "content-type": "application/json",
          },
          method: "POST",
        }
      );

      expect(response.status, await response.clone().text()).toBe(200);

      await expect
        .poll(
          async () => {
            const deliveries = await webhookReceiverDeliveries(receiverName);

            return deliveries.length;
          },
          { timeout: 60_000 }
        )
        .toBe(1);
      const received = await webhookReceiverDeliveries(receiverName);

      expect(
        received.map(({ body, event, verified }) => ({
          event,
          verified,
          reader: body.data.reader_name,
          reply: body.data.reply,
          subject: body.data.subject,
        }))
      ).toEqual([
        {
          subject,
          event: "contact_message.received",
          reader: WEBHOOKS_READER.name,
          reply: false,
          verified: true,
        },
      ]);

      await openPage(page);

      const sent = section(page, "Deliveries")
        .getByRole("row")
        .filter({ hasText: "Contact message received" })
        .filter({ hasText: receiverUrl });

      await expect(async () => {
        await page.reload();
        await expect(sent.filter({ hasText: "Delivered" })).toHaveCount(1, {
          timeout: 3000,
        });
      }).toPass({ timeout: 60_000 });
    });

    test("pages through more keys than one page holds, and revokes one on a later page", async ({
      page,
    }) => {
      // Older than every key the tests above create, so the oldest of them is
      // past the first page whatever those left behind.
      runSql(`
        INSERT INTO tenant_api_keys (
            id, tenant_id, name, prefix, key_hash, scopes, created_at
        )
        SELECT
            gen_random_uuid(),
            t.id,
            'Older key ' || lpad(n::text, 2, '0'),
            'olderkeyaaa' || chr(96 + n),
            sha256(convert_to('olderkeyaaa' || chr(96 + n), 'UTF8')),
            ARRAY['catalog:read'],
            timestamptz '2026-01-01 00:00:00+00' + make_interval(days => n)
        FROM tenants t, generate_series(1, ${OLDER_KEY_COUNT}) AS n
        WHERE t.public_id = 'WhokTNNTAAA1'
      `);

      await openPage(page);
      const keys = section(page, "API keys");
      const pager = keys.getByRole("navigation", { name: "API key pages" });
      const oldest = keys.getByRole("row").filter({ hasText: "Older key 01" });

      // The first page: a header and twenty keys, the oldest not among them.
      await expect(keys.getByRole("row")).toHaveCount(21);
      await expect(oldest).toHaveCount(0);

      await pager.getByRole("link", { name: "Next" }).click();
      await expect(page).toHaveURL(/[?&]keys_token=/u);
      await expect(oldest).toContainText("Active");

      await oldest.getByRole("button", { name: "Revoke Older key 01" }).click();
      await page
        .getByRole("alertdialog")
        .getByRole("button", { name: "Revoke the key" })
        .click();

      // The key is revoked where it was listed, on the page it was found on.
      await expect(oldest).toContainText("Revoked");
      await expect(page).toHaveURL(/[?&]keys_token=/u);

      await pager.getByRole("link", { name: "Previous" }).click();
      await expect(oldest).toHaveCount(0);
      await expect(keys.getByRole("row")).toHaveCount(21);
    });
  });
});
