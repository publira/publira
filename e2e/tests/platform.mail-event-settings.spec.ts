import { createHmac, randomBytes } from "node:crypto";

import type {
  APIRequestContext,
  APIResponse,
  Locator,
  Page,
} from "@playwright/test";
import { expect, test } from "@playwright/test";

import { applyScenarioSql, querySql, quoteSqlLiteral, runSql } from "../src/db";
import { docsSection } from "../src/docs-screenshots";
import { requestOnEdge } from "../src/edge-request";
import { fillField } from "../src/forms";
import {
  clearMessagesTo,
  countArrivedMessagesTo,
  waitForMessageTo,
} from "../src/mail";
import {
  outboxCheckpoint,
  waitForWorker,
  waitForWorkerToLetGo,
} from "../src/outbox";
import { signInAsPlatformOperator } from "../src/platform";
import {
  MAIL_EVENTS_AUDITOR,
  MAIL_EVENTS_BOUNCED_TENANT,
  MAIL_EVENTS_DELIVERED_TENANT,
  MAIL_EVENTS_OPERATOR,
  MAIL_EVENTS_READER_EMAIL,
  MAILGUN_SIGNING_KEY,
  PLATFORM_MAIL_EVENTS_SCENARIO,
  SES_WEBHOOK_TOKEN,
} from "../src/scenarios/platform-mail-events";
import { WEB_PLATFORM_BASE_URL } from "../src/urls";

const EMAIL_PATH = "/services/email";

const SENDGRID_VERIFICATION_KEY =
  "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEZ4pQ8mail+events+e2e+public+key==";

const SES_TOPIC_ARN = "arn:aws:sns:us-east-1:123456789012:publira-mail-events";

const SAVED_MESSAGE = "The bounce and complaint report settings were saved.";

const CONFLICT_MESSAGE =
  "Another operator changed the bounce and complaint report settings, so nothing was saved. Reload the screen and try again.";

const READ_ONLY_MESSAGE =
  "Only an Operator or a Super admin can change this. You have read-only access.";

const webhookUrl = (provider: string): string =>
  `${WEB_PLATFORM_BASE_URL}/api/v1/webhook/mail-events/${provider}`;

const section = (page: Page): Locator =>
  docsSection(page, "Bounce and complaint reports");

const enabledCheckbox = (page: Page): Locator =>
  section(page).getByRole("checkbox", { name: "Act on the reports" });

/** The provider, whether it is on, and the names of its stored credentials. */
const storedSettings = (): string =>
  querySql(`
    SELECT provider || ' ' || enabled || ' ' || (
      SELECT COALESCE(string_agg(key, ',' ORDER BY key), '')
      FROM jsonb_object_keys(credentials_encrypted) AS key
    )
    FROM platform_mail_event_config;
  `);

const chooseProvider = async (page: Page, name: string): Promise<void> => {
  await section(page).getByRole("combobox", { name: "Mail provider" }).click();
  await page.getByRole("option", { exact: true, name }).click();
};

const submit = async (page: Page): Promise<void> => {
  await section(page)
    .getByRole("button", { exact: true, name: "Save" })
    .click();
};

/** Save, and load the screen again as a later visit finds it. */
const saveAndReload = async (page: Page): Promise<void> => {
  await submit(page);
  await expect(section(page).getByText(SAVED_MESSAGE)).toBeVisible();
  await page.reload();
  await expect(section(page)).toBeVisible();
};

/**
 * Collect what every answer to `page` carries from here on: the screens, and
 * what a save and the refresh after it send back.
 */
const recordAnswers = (page: Page): (() => Promise<string>) => {
  const bodies: Promise<string>[] = [];

  page.on("response", (response) => {
    if (response.url().startsWith(`${WEB_PLATFORM_BASE_URL}${EMAIL_PATH}`)) {
      // A redirect and an answer the page has navigated away from have no body.
      bodies.push(response.text().catch(() => ""));
    }
  });

  return async () => {
    const texts = await Promise.all(bodies);

    return texts.join("\n");
  };
};

/**
 * Post an announcement in a tenant the way its console does: the rows, and the
 * event the worker files every reader's notification from.
 */
const postAnnouncement = (tenantPublicId: string, title: string): void => {
  runSql(`
    WITH tenant AS (
      SELECT id FROM tenants
      WHERE public_id = ${quoteSqlLiteral(tenantPublicId)}
    ),
    announcement AS (
      INSERT INTO announcements (id, tenant_id, announcement_type)
      SELECT uuidv7(), id, 'announcement' FROM tenant
      RETURNING id, tenant_id
    ),
    translation AS (
      INSERT INTO announcement_translations (
        id, announcement_id, tenant_id, locale, title, body
      )
      SELECT uuidv7(), id, tenant_id, 'en', ${quoteSqlLiteral(title)}, 'Body.'
      FROM announcement
    )
    INSERT INTO outbox_events (
      id, tenant_id, event_type, payload, idempotency_key
    )
    SELECT
      uuidv7(),
      tenant_id,
      'announcement_notification',
      jsonb_build_object('tenant_id', tenant_id, 'announcement_id', id),
      'announcement_notification:' || id
    FROM announcement;
  `);
};

/** The Message-ID of the one mail sent to the reader of a tenant so far. */
const sentMessageId = (tenantPublicId: string): string =>
  querySql(`
    SELECT d.message_id
    FROM notification_email_deliveries d
    JOIN tenants t ON t.id = d.tenant_id
    WHERE t.public_id = ${quoteSqlLiteral(tenantPublicId)}
      AND d.relay = 'platform';
  `);

/** Whether the reader of a tenant is known for an address that takes no mail. */
const isUndeliverable = (tenantPublicId: string): boolean =>
  querySql(`
    SELECT u.email_undeliverable_at IS NOT NULL
    FROM users u
    JOIN tenants t ON t.id = u.tenant_id
    WHERE t.public_id = ${quoteSqlLiteral(tenantPublicId)};
  `) === "t";

/** Report the mail `messageId` names as bounced, the way Mailgun signs it. */
const reportBounce = async (
  request: APIRequestContext,
  messageId: string,
  signingKey: string
): Promise<APIResponse> => {
  const timestamp = String(
    Math.floor(Temporal.Now.instant().epochMilliseconds / 1000)
  );

  const token = randomBytes(25).toString("hex");

  return await requestOnEdge(request, webhookUrl("mailgun"), {
    data: {
      "event-data": {
        event: "failed",
        reason: "bounce",
        recipient: MAIL_EVENTS_READER_EMAIL,
        severity: "permanent",
        "user-variables": { publira_message_id: messageId },
      },
      signature: {
        signature: createHmac("sha256", signingKey)
          .update(timestamp + token)
          .digest("hex"),
        timestamp,
        token,
      },
    },
    maxRedirects: 0,
    method: "POST",
  });
};

/** Start over: no settings saved, and no mail sent or reported. */
const reset = async (): Promise<void> => {
  await waitForWorkerToLetGo(MAIL_EVENTS_BOUNCED_TENANT);
  await waitForWorkerToLetGo(MAIL_EVENTS_DELIVERED_TENANT);
  applyScenarioSql(PLATFORM_MAIL_EVENTS_SCENARIO);
  runSql("DELETE FROM platform_mail_event_config;");
  await clearMessagesTo(MAIL_EVENTS_READER_EMAIL);
};

/**
 * The Platform Console's bounce and complaint reports: the settings, and the
 * webhook a provider posts to. The install holds one row of settings, which the
 * seed leaves out.
 */
test.describe("web-platform bounce and complaint reports", () => {
  test.describe.configure({ mode: "serial" });

  test.beforeAll(reset);

  test.afterAll(reset);

  test("an operator saves, changes, and turns off Amazon SES, and no answer carries the token", async ({
    page,
  }) => {
    const answers = recordAnswers(page);
    await signInAsPlatformOperator(page, MAIL_EVENTS_OPERATOR, EMAIL_PATH);
    await expect(section(page).getByText("Not set")).toBeVisible();

    await chooseProvider(page, "Amazon SES");
    await expect(
      section(page).getByText(
        webhookUrl("ses").replace("://", "://events:<token>@")
      )
    ).toBeVisible();
    await enabledCheckbox(page).check();
    await fillField(
      section(page).getByLabel(/^Webhook token/u),
      SES_WEBHOOK_TOKEN
    );
    await fillField(section(page).getByLabel(/^SNS topic ARN/u), SES_TOPIC_ARN);
    await saveAndReload(page);

    await expect(
      section(page).getByText("Ready", { exact: true })
    ).toBeVisible();
    await expect(section(page).getByLabel(/^SNS topic ARN/u)).toHaveValue(
      SES_TOPIC_ARN
    );
    await expect(section(page).getByLabel(/^Webhook token/u)).not.toHaveValue(
      SES_WEBHOOK_TOKEN
    );
    expect(storedSettings()).toBe("ses true topic_arn,webhook_token");

    await fillField(
      section(page).getByLabel(/^SNS topic ARN/u),
      `${SES_TOPIC_ARN}-2`
    );
    await saveAndReload(page);
    await expect(section(page).getByLabel(/^SNS topic ARN/u)).toHaveValue(
      `${SES_TOPIC_ARN}-2`
    );

    await enabledCheckbox(page).uncheck();
    await saveAndReload(page);
    await expect(
      section(page).getByText("Disabled", { exact: true })
    ).toBeVisible();
    expect(storedSettings()).toBe("ses false topic_arn,webhook_token");

    const carried = await answers();
    expect(carried).toContain(SES_TOPIC_ARN);
    expect(carried).not.toContain(SES_WEBHOOK_TOKEN);
  });

  test("an operator moves to SendGrid, and turns it off", async ({ page }) => {
    await signInAsPlatformOperator(page, MAIL_EVENTS_OPERATOR, EMAIL_PATH);
    await chooseProvider(page, "SendGrid");
    await expect(
      section(page).getByText(
        "Saving with a different provider deletes the credentials stored for Amazon SES."
      )
    ).toBeVisible();
    await enabledCheckbox(page).check();
    await fillField(
      section(page).getByLabel(/^Verification key/u),
      SENDGRID_VERIFICATION_KEY
    );
    await saveAndReload(page);
    expect(storedSettings()).toBe("sendgrid true verification_key");

    await fillField(
      section(page).getByLabel(/^Verification key/u),
      `${SENDGRID_VERIFICATION_KEY}=`
    );
    await enabledCheckbox(page).uncheck();
    await saveAndReload(page);
    await expect(section(page).getByLabel(/^Verification key/u)).toHaveValue(
      `${SENDGRID_VERIFICATION_KEY}=`
    );
    expect(storedSettings()).toBe("sendgrid false verification_key");
  });

  test("an operator moves to Mailgun, replaces its key, and turns it off and on", async ({
    page,
  }) => {
    const answers = recordAnswers(page);
    await signInAsPlatformOperator(page, MAIL_EVENTS_OPERATOR, EMAIL_PATH);
    await chooseProvider(page, "Mailgun");
    await enabledCheckbox(page).check();
    await fillField(
      section(page).getByLabel(/^HTTP webhook signing key/u),
      "a-key-to-replace"
    );
    await saveAndReload(page);
    expect(storedSettings()).toBe("mailgun true webhook_signing_key");

    await section(page).getByRole("button", { name: "Change" }).click();
    await fillField(
      section(page).getByLabel(/^HTTP webhook signing key/u),
      MAILGUN_SIGNING_KEY
    );
    await enabledCheckbox(page).uncheck();
    await saveAndReload(page);
    expect(storedSettings()).toBe("mailgun false webhook_signing_key");

    await enabledCheckbox(page).check();
    await saveAndReload(page);
    expect(storedSettings()).toBe("mailgun true webhook_signing_key");

    expect(await answers()).not.toContain(MAILGUN_SIGNING_KEY);
  });

  test("a save based on settings another operator has changed is refused", async ({
    page,
  }) => {
    await signInAsPlatformOperator(page, MAIL_EVENTS_OPERATOR, EMAIL_PATH);
    await expect(enabledCheckbox(page)).toBeChecked();
    runSql(
      "UPDATE platform_mail_event_config SET revision = revision + 1, updated_at = NOW();"
    );

    await enabledCheckbox(page).uncheck();
    await submit(page);

    await expect(section(page).getByText(CONFLICT_MESSAGE)).toBeVisible();
    expect(storedSettings()).toBe("mailgun true webhook_signing_key");
  });

  test("an Auditor sees the settings and cannot change them", async ({
    page,
  }) => {
    await signInAsPlatformOperator(page, MAIL_EVENTS_AUDITOR, EMAIL_PATH);

    await expect(
      section(page).getByText("Ready", { exact: true })
    ).toBeVisible();
    await expect(enabledCheckbox(page)).toBeDisabled();
    await expect(
      section(page).getByRole("button", { exact: true, name: "Save" })
    ).toBeDisabled();
    await expect(page.getByText(READ_ONLY_MESSAGE)).toBeVisible();
  });

  test("a signed bounce stops the mail of the reader it names, and of nobody else", async ({
    request,
  }) => {
    postAnnouncement(MAIL_EVENTS_BOUNCED_TENANT, "Before the bounce");
    await waitForMessageTo(MAIL_EVENTS_READER_EMAIL, (message) =>
      message.text.includes("Before the bounce")
    );
    const messageId = sentMessageId(MAIL_EVENTS_BOUNCED_TENANT);
    expect(messageId).not.toBe("");

    const forged = await reportBounce(
      request,
      messageId,
      "another-signing-key"
    );

    expect(forged.status()).toBe(401);
    expect(forged.headers()["www-authenticate"]).toMatch(/^Basic /u);
    expect(isUndeliverable(MAIL_EVENTS_BOUNCED_TENANT)).toBe(false);

    const signed = await reportBounce(request, messageId, MAILGUN_SIGNING_KEY);
    expect(signed.status()).toBe(200);
    expect(isUndeliverable(MAIL_EVENTS_BOUNCED_TENANT)).toBe(true);
    expect(isUndeliverable(MAIL_EVENTS_DELIVERED_TENANT)).toBe(false);

    await clearMessagesTo(MAIL_EVENTS_READER_EMAIL);
    const checkpoint = outboxCheckpoint(MAIL_EVENTS_BOUNCED_TENANT);
    postAnnouncement(MAIL_EVENTS_BOUNCED_TENANT, "After the bounce");
    postAnnouncement(MAIL_EVENTS_DELIVERED_TENANT, "To the other tenant");

    await waitForMessageTo(MAIL_EVENTS_READER_EMAIL, (message) =>
      message.text.includes("To the other tenant")
    );
    await waitForWorker(checkpoint);
    expect(await countArrivedMessagesTo(MAIL_EVENTS_READER_EMAIL)).toBe(1);
  });

  test("the webhook answers without a session, and the paths around it ask for one", async ({
    request,
  }) => {
    const unknown = await requestOnEdge(request, webhookUrl("unknown"), {
      data: "{}",
      maxRedirects: 0,
      method: "POST",
    });

    expect(unknown.status()).toBe(404);

    const answers = await Promise.all(
      [
        "/api/v1/webhook/mail-events",
        "/api/v1/webhook/other/mailgun",
        "/api/v1/audit-logs/csv",
        EMAIL_PATH,
      ].map((path) =>
        requestOnEdge(request, `${WEB_PLATFORM_BASE_URL}${path}`, {
          maxRedirects: 0,
        })
      )
    );

    for (const answer of answers) {
      expect(answer.status(), answer.url()).toBe(307);
      expect(answer.headers().location).toContain("/login");
    }
  });
});
