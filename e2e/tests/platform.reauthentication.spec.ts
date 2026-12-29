import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

import { deletePlatformOperatorsByEmails } from "../src/db";
import { fillField } from "../src/forms";
import { SEED_PLATFORM_SUPER_ADMIN } from "../src/scenarios/platform-tenants";
import { fillLoginForm } from "../src/session";
import { uniqueSuffix } from "../src/unique-suffix";
import { WEB_PLATFORM_BASE_URL } from "../src/urls";

/**
 * A change a session someone else got hold of could do the most harm with —
 * here, adding an operator — asks the operator to confirm it's them even
 * while they are signed in: a wrong password changes nothing, the right one
 * makes the change as it was submitted, and the next such change in the same
 * session, on a page loaded afresh, does not ask again.
 *
 * The page signs in through the form rather than `signInAsPlatformOperator`,
 * which answers the dialog by itself for every other suite.
 */

const PAGE_PATH = "/operators/new";

const added: string[] = [];

test.afterEach(() => {
  deletePlatformOperatorsByEmails(added.splice(0));
});

const submitOperator = async (page: Page, email: string): Promise<void> => {
  added.push(email);
  await fillField(
    page.getByRole("textbox", { name: /^Name/u }),
    `E2E Confirmed Operator ${email}`
  );
  await fillField(
    page.getByRole("textbox", { name: /^Email address/u }),
    email
  );
  await page.getByRole("combobox").click();
  await page.getByRole("option", { exact: true, name: "Auditor" }).click();
  await page.getByRole("button", { name: "Add" }).click();
};

test("asks the operator to confirm it's them before an operator is added, and not again for a while", async ({
  page,
}) => {
  await page.goto(
    `${WEB_PLATFORM_BASE_URL}/login?next=${encodeURIComponent(PAGE_PATH)}`
  );
  await fillLoginForm(page, SEED_PLATFORM_SUPER_ADMIN);
  await page.waitForURL((url) => url.pathname === PAGE_PATH);

  const first = `confirmed-${uniqueSuffix()}@example.com`;
  const second = `confirmed-${uniqueSuffix()}@example.com`;

  await submitOperator(page, first);

  const dialog = page.getByRole("dialog", { name: "Confirm it's you" });
  await expect(dialog).toBeVisible();
  // The modal dialog hides the screen behind it from the accessibility tree,
  // so the refused form's message is found by its text alone.
  await expect(
    page.getByText("Confirm it's you to make this change.")
  ).toBeVisible();
  // The seeded operator holds no authenticator, so the password is all the
  // dialog asks for.
  await expect(
    dialog.getByLabel("Or a code from your authenticator app")
  ).toHaveCount(0);

  const password = dialog.locator('input[name="password"]');
  await fillField(password, "not-the-password");
  await dialog.getByRole("button", { name: "Continue" }).click();
  await expect(
    dialog.getByText("The password is not correct.").first()
  ).toBeVisible();

  await fillField(password, SEED_PLATFORM_SUPER_ADMIN.password);
  await dialog.getByRole("button", { name: "Continue" }).click();

  // The refused form goes out again as it was filled in.
  await page.waitForURL((url) => url.pathname === "/operators");
  await expect(page.locator("tr", { hasText: first })).toBeVisible();

  // A page loaded afresh still holds the step-up the first change earned.
  await page.goto(`${WEB_PLATFORM_BASE_URL}${PAGE_PATH}`);
  await submitOperator(page, second);

  await page.waitForURL((url) => url.pathname === "/operators");
  await expect(page.locator("tr", { hasText: second })).toBeVisible();
  await expect(dialog).toBeHidden();
});
