import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import { applyScenarioSql, querySql, quoteSqlLiteral } from "../src/db";
import { fillField } from "../src/forms";
import { formMessage, signInAsPlatformOperator } from "../src/platform";
import {
  PLATFORM_TENANT_COINS_AUDITOR,
  PLATFORM_TENANT_COINS_OPERATOR,
  PLATFORM_TENANT_COINS_SCENARIO,
} from "../src/scenarios/platform-tenant-coins";
import { SEED_PLATFORM_SUPER_ADMIN } from "../src/scenarios/platform-tenants";

/**
 * Saves of the Platform Console's **Security** and **Rate limits** pages. Each
 * saves its part of one policy row against the revision it was rendered at,
 * so their suites run one after another here rather than beside one another,
 * where each would refuse the other's save as stale.
 */

const SECURITY_POLICY_PATH = "/policies/security";

const RATE_LIMITS_PATH = "/policies/rate-limits";

const ALLOW_TENANT_COINS = "Allow tenants to issue coins";

const allowanceCheckbox = (page: Page) =>
  page.getByRole("checkbox", { exact: true, name: ALLOW_TENANT_COINS });

const storedAllowance = (): string =>
  querySql(
    "SELECT tenant_coins_allowed::text FROM platform_policy_config WHERE singleton;"
  );

/**
 * The policy saves recorded for the suite's Operator. Counted per actor
 * because nothing in the suite deletes `platform_audit_logs`, so earlier runs
 * leave rows of the same action behind.
 */
const policySavesByOperator = (): number =>
  Number(
    querySql(`
      SELECT COUNT(*)::text
      FROM platform_audit_logs l
      JOIN platform_users pu ON pu.id = l.actor_platform_user_id
      WHERE pu.public_id = ${quoteSqlLiteral(PLATFORM_TENANT_COINS_OPERATOR.publicId)}
        AND l.action = 'platform_policy_updated'
        AND l.outcome = 'success';
    `)
  );

/**
 * One count of a limit on **Rate limits**: the row is named by the limit, and
 * the count's own label by its window alone.
 */
const limitField = (page: Page, title: string, window: string) =>
  page
    .getByRole("group", { exact: true, name: title })
    .getByRole("spinbutton", { name: `Per ${window}` });

const publicApiReadsField = (page: Page) =>
  limitField(page, "Public API calls", "10 seconds");

/** The limit `publira server` charges a client's public API calls against. */
const storedPublicApiReads = (): string =>
  querySql(
    "SELECT anonymous_read_public_api_limit_per_10_seconds::text FROM platform_policy_config WHERE singleton;"
  );

/**
 * Each limit's title with the columns its two counts save to. The values
 * raise every built-in one, so that a save moves every column.
 */
const SAVED_LIMITS = [
  {
    column: "legal_page_agreement_limit",
    label: "Terms agreements",
    shorter: 11,
    window: "minute",
  },
  {
    column: "identity_link_limit",
    label: "Account link requests",
    shorter: 6,
    window: "minute",
  },
  {
    column: "icon_change_limit",
    label: "Icon changes",
    shorter: 7,
    window: "minute",
  },
  {
    column: "passkey_limit",
    label: "Passkey actions",
    shorter: 12,
    window: "minute",
  },
  {
    column: "push_device_limit",
    label: "Push notification registrations and removals",
    shorter: 9,
    window: "minute",
  },
  {
    column: "follow_limit",
    label: "Follows and unfollows",
    shorter: 31,
    window: "minute",
  },
  {
    column: "profile_update_limit",
    label: "Profile changes",
    shorter: 11,
    window: "minute",
  },
  {
    column: "mark_as_read_limit",
    label: "Marks as read",
    shorter: 61,
    window: "minute",
  },
  {
    column: "reading_progress_limit",
    label: "Reading progress saves",
    shorter: 61,
    window: "minute",
  },
  {
    column: "comment_withdrawal_limit",
    label: "Comment withdrawals",
    shorter: 11,
    window: "minute",
  },
  {
    column: "series_remainder_checkout_limit",
    label: "Checkouts of the rest of a series",
    shorter: 13,
    window: "minute",
  },
  {
    column: "subscription_checkout_limit",
    label: "Subscriptions started",
    shorter: 14,
    window: "minute",
  },
  {
    column: "coin_payment_limit",
    label: "Coin payments",
    shorter: 21,
    window: "minute",
  },
  {
    column: "purchase_checkout_limit",
    label: "Purchases started",
    shorter: 15,
    window: "minute",
  },
  {
    column: "promotion_code_attempt_limit",
    label: "Promotion code lookups",
    shorter: 8,
    window: "minute",
  },
  {
    column: "data_export_limit",
    label: "Data download requests",
    shorter: 2,
    window: "hour",
  },
  {
    column: "content_view_limit_per_client",
    label: "Page views recorded",
    shorter: 45,
    window: "minute",
  },
  {
    column: "payment_webhook_limit_per_client",
    label: "Unsigned payment notifications",
    shorter: 90,
    window: "minute",
  },
  {
    column: "inbound_email_reply_limit_per_message",
    label: "Mailed replies stored per contact message",
    shorter: 7,
    window: "hour",
  },
  {
    column: "inbound_email_reply_limit_per_tenant",
    label: "Mailed replies stored per tenant",
    shorter: 250,
    window: "hour",
  },
  {
    column: "api_key_request_limit",
    label: "API key requests",
    shorter: 1001,
    window: "minute",
  },
] as const;

const LIMIT_COLUMNS = SAVED_LIMITS.flatMap(({ column, window }) => [
  `${column}_per_${window}`,
  `${column}_per_day`,
]);

/** The stored values, in the order of `LIMIT_COLUMNS`. */
const storedLimits = (): string[] =>
  querySql(
    `SELECT concat_ws(',', ${LIMIT_COLUMNS.join(", ")}) FROM platform_policy_config WHERE singleton;`
  ).split(",");

const saveSecurityPolicy = async (page: Page): Promise<void> => {
  await page.getByRole("button", { name: "Save security policy" }).click();
};

const saveRateLimits = async (page: Page): Promise<void> => {
  await page.getByRole("button", { name: "Save rate limits" }).click();
};

/** What the **Security** page saves, which a save of the limits keeps. */
const storedSecuritySettings = (): string =>
  querySql(
    "SELECT concat_ws(',', disposable_email_domains_url, mfa_required_for_platform_operator, mfa_required_for_tenant_admin, tenant_coins_allowed) FROM platform_policy_config WHERE singleton;"
  );

test.describe.configure({ mode: "serial" });

let limitsBefore: string[];

test.beforeAll(() => {
  applyScenarioSql(PLATFORM_TENANT_COINS_SCENARIO);
  limitsBefore = storedLimits();
});

test.afterAll(() => {
  applyScenarioSql(PLATFORM_TENANT_COINS_SCENARIO);
  // Back to the built-in value, which every other suite reads behind.
  querySql(`
    UPDATE platform_policy_config
    SET anonymous_read_public_api_limit_per_10_seconds = 640,
        revision = revision + 1,
        updated_at = NOW()
    WHERE singleton
      AND anonymous_read_public_api_limit_per_10_seconds <> 640;
  `);
  querySql(`
    UPDATE platform_policy_config
    SET ${LIMIT_COLUMNS.map(
      (column, index) => `${column} = ${limitsBefore[index]}`
    ).join(", ")},
        revision = revision + 1,
        updated_at = NOW()
    WHERE singleton;
  `);
});

test.describe("tenant coin allowance on Security", () => {
  test("an Operator turns the allowance on and off, and each save is audited", async ({
    page,
  }) => {
    await signInAsPlatformOperator(
      page,
      PLATFORM_TENANT_COINS_OPERATOR,
      SECURITY_POLICY_PATH
    );
    await expect(allowanceCheckbox(page)).not.toBeChecked();
    const savesBefore = policySavesByOperator();
    const limits = storedLimits();

    await allowanceCheckbox(page).setChecked(true);
    await saveSecurityPolicy(page);
    await expect(formMessage(page)).toContainText("Security policy saved.");

    // The page reads back what was stored, not the form it submitted.
    await page.reload();
    await expect(allowanceCheckbox(page)).toBeChecked();
    expect(storedAllowance()).toBe("true");

    await allowanceCheckbox(page).setChecked(false);
    await saveSecurityPolicy(page);
    await expect(formMessage(page)).toContainText("Security policy saved.");

    await page.reload();
    await expect(allowanceCheckbox(page)).not.toBeChecked();
    expect(storedAllowance()).toBe("false");
    expect(policySavesByOperator()).toBe(savesBefore + 2);
    // The page saves its switches alone; the limits stay as they were stored.
    expect(storedLimits()).toEqual(limits);
  });

  test("an Auditor sees the allowance and cannot change it", async ({
    page,
  }) => {
    await signInAsPlatformOperator(
      page,
      PLATFORM_TENANT_COINS_AUDITOR,
      SECURITY_POLICY_PATH
    );
    await expect(allowanceCheckbox(page)).not.toBeChecked();
    await expect(allowanceCheckbox(page)).toBeDisabled();
    await expect(
      page.getByRole("button", { name: "Save security policy" })
    ).toBeDisabled();
    await expect(
      page.getByText(
        "Only an Operator or a Super admin can change this. You have read-only access."
      )
    ).toBeVisible();
  });
});

test.describe("anonymous read limits on Rate limits", () => {
  test("an operator raises a read limit, and the server stores what was saved", async ({
    page,
  }) => {
    await signInAsPlatformOperator(
      page,
      SEED_PLATFORM_SUPER_ADMIN,
      RATE_LIMITS_PATH
    );
    await expect(publicApiReadsField(page)).toHaveValue(storedPublicApiReads());

    await fillField(publicApiReadsField(page), "700");
    await saveRateLimits(page);
    await expect(formMessage(page)).toContainText("Rate limits saved.");

    await page.reload();
    await expect(publicApiReadsField(page)).toHaveValue("700");
    expect(storedPublicApiReads()).toBe("700");
  });

  // 320 is what the sample edge configurations admit from one client in 10
  // seconds, the least the server accepts.
  test("a value below what the edge admits is not submitted", async ({
    page,
  }) => {
    await signInAsPlatformOperator(
      page,
      SEED_PLATFORM_SUPER_ADMIN,
      RATE_LIMITS_PATH
    );
    const stored = storedPublicApiReads();

    await fillField(publicApiReadsField(page), "319");
    await saveRateLimits(page);

    expect(
      await publicApiReadsField(page).evaluate(
        (input: HTMLInputElement) => input.validity.rangeUnderflow
      )
    ).toBe(true);
    expect(storedPublicApiReads()).toBe(stored);
  });
});

test.describe("reader, inbound email, and API key limits on Rate limits", () => {
  test("an operator sees what is stored and saves all of them", async ({
    page,
  }) => {
    await signInAsPlatformOperator(
      page,
      SEED_PLATFORM_SUPER_ADMIN,
      RATE_LIMITS_PATH
    );

    const stored = storedLimits();
    const securitySettings = storedSecuritySettings();

    await Promise.all(
      SAVED_LIMITS.flatMap(({ label, window }, index) => [
        expect(limitField(page, label, window)).toHaveValue(
          String(stored[index * 2])
        ),
        expect(limitField(page, label, "day")).toHaveValue(
          String(stored[index * 2 + 1])
        ),
      ])
    );

    for (const { label, shorter, window } of SAVED_LIMITS) {
      // oxlint-disable-next-line no-await-in-loop -- filling takes the focus, so two at once type into each other
      await fillField(limitField(page, label, window), String(shorter));
      // oxlint-disable-next-line no-await-in-loop -- as above
      await fillField(limitField(page, label, "day"), String(shorter * 100));
    }

    await saveRateLimits(page);
    await expect(formMessage(page)).toContainText("Rate limits saved.");

    expect(storedLimits()).toEqual(
      SAVED_LIMITS.flatMap(({ shorter }) => [
        String(shorter),
        String(shorter * 100),
      ])
    );
    // The page saves the limits alone; the Security page's switches and list
    // stay as they were stored.
    expect(storedSecuritySettings()).toBe(securitySettings);

    await page.reload();

    const [{ label, shorter, window }] = SAVED_LIMITS;
    await expect(limitField(page, label, window)).toHaveValue(String(shorter));
  });

  test("a daily limit below its hourly one is refused beside the daily field", async ({
    page,
  }) => {
    await signInAsPlatformOperator(
      page,
      SEED_PLATFORM_SUPER_ADMIN,
      RATE_LIMITS_PATH
    );
    const stored = storedLimits();
    const label = "Mailed replies stored per contact message";

    await fillField(limitField(page, label, "hour"), "10");
    await fillField(limitField(page, label, "day"), "9");
    await saveRateLimits(page);

    await expect(limitField(page, label, "day")).toHaveAccessibleDescription(
      `The daily limit for ${label} must be at least its per-hour limit.`
    );
    await expect(limitField(page, label, "day")).toHaveAttribute(
      "aria-invalid",
      "true"
    );
    expect(storedLimits()).toEqual(stored);
  });
});

test.describe("finding a limit on Rate limits", () => {
  test("a group's link scrolls its limits into view", async ({ page }) => {
    await signInAsPlatformOperator(
      page,
      SEED_PLATFORM_SUPER_ADMIN,
      RATE_LIMITS_PATH
    );

    await page
      .getByRole("navigation", { name: "Groups of rate limits" })
      .getByRole("link", { name: "Email" })
      .click();

    await expect(page).toHaveURL(/#email$/u);
    await expect(
      limitField(page, "Mailed replies stored per tenant", "day")
    ).toBeInViewport();
  });
});

test.describe("Rate limits on a phone", () => {
  test.use({ viewport: { height: 844, width: 390 } });

  test("limits from two groups are changed and saved without scrolling sideways", async ({
    page,
  }) => {
    await signInAsPlatformOperator(
      page,
      SEED_PLATFORM_SUPER_ADMIN,
      RATE_LIMITS_PATH
    );
    const stored = storedLimits();
    const follows = limitField(page, "Follows and unfollows", "minute");
    const apiKeys = limitField(page, "API key requests", "day");

    // The save button stays at the foot of the window from the top down.
    await expect(
      page.getByRole("button", { name: "Save rate limits" })
    ).toBeInViewport();
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth
      )
    ).toBe(true);

    await fillField(follows, "32");
    await fillField(apiKeys, "100200");
    await expect(
      page.getByRole("button", { name: "Save rate limits" })
    ).toBeInViewport();
    await saveRateLimits(page);
    await expect(formMessage(page)).toContainText("Rate limits saved.");
    await expect(formMessage(page)).toBeInViewport();

    await page.reload();
    await expect(follows).toHaveValue("32");
    await expect(apiKeys).toHaveValue("100200");

    const followIndex = LIMIT_COLUMNS.indexOf("follow_limit_per_minute");
    const apiKeyIndex = LIMIT_COLUMNS.indexOf("api_key_request_limit_per_day");
    expect(storedLimits()).toEqual(
      stored.map((value, index) => {
        if (index === followIndex) {
          return "32";
        }

        return index === apiKeyIndex ? "100200" : value;
      })
    );
  });
});
