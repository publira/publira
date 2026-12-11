import type { Locator, Page } from "@playwright/test";

import { fillField } from "./forms";

/**
 * Either console's Confirm it's you dialog, in whichever language it renders:
 * the one dialog that asks for the current password.
 */
export const reauthenticationDialog = (page: Page): Locator =>
  page.getByRole("dialog").filter({
    has: page.locator(
      'input[name="password"][autocomplete="current-password"]'
    ),
  });

/**
 * Answer the console's Confirm it's you with `password` whenever it opens on
 * `page`, as the operator who just signed in would.
 *
 * A test of what an operation asking for a re-authentication does is not a
 * test of the dialog in front of it, and the console sends the refused form
 * again by itself once the password is in, so the test carries on from the
 * click that submitted it. `admin.reauthentication.spec.ts` and
 * `platform.reauthentication.spec.ts` test the dialog itself, on a page this
 * was not called for.
 *
 * A page signed in again, as another account, answers with that account's
 * password alone: the handler the earlier sign-in left is replaced.
 */
export const answerReauthentication = async (
  page: Page,
  password: string
): Promise<void> => {
  await page.removeLocatorHandler(reauthenticationDialog(page));
  await page.addLocatorHandler(reauthenticationDialog(page), async (dialog) => {
    await fillField(dialog.locator('input[name="password"]'), password);
    // The dialog's own submit, after Cancel and, in the tenant console, the
    // passkey's.
    await dialog.locator('button[type="submit"]').last().click();
  });
};
