import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

import { selectOption, signInAsSeedAdmin } from "../src/admin";
import { applyScenarioSql } from "../src/db";
import { fillField } from "../src/forms";
import { clearMessagesTo, waitForMessageTo } from "../src/mail";
import { SEED_ADMIN } from "../src/scenarios/admin-publish";
import {
  CONTACT_INBOX_FROM_GUEST,
  CONTACT_INBOX_FROM_READER,
  CONTACT_INBOX_HANDLED,
  CONTACT_INBOX_SCENARIO,
} from "../src/scenarios/contact-inbox";

/** Search the inbox for `reference`, spelled as staff typed it. */
const findByReference = async (page: Page, reference: string) => {
  await fillField(
    page.getByRole("searchbox", { exact: true, name: "Reference" }),
    reference
  );
  await page.getByRole("button", { exact: true, name: "Find" }).click();
};

/**
 * Reading the messages readers sent the tenant, finding one by the reference
 * its reader quotes, marking one dealt with, and answering one from its page.
 *
 * The messages are seeded rather than sent, so the states and senders the
 * inbox tells apart are the same on every run. Sending one from the public
 * site is `storefront.contact-form.spec.ts`.
 */
test.describe("web-admin contact inbox", () => {
  test.describe.configure({ mode: "serial" });

  test.beforeAll(() => {
    applyScenarioSql(CONTACT_INBOX_SCENARIO);
  });

  test.afterAll(() => {
    applyScenarioSql(CONTACT_INBOX_SCENARIO);
  });

  test("staff open the inbox from the navigation and filter it by state", async ({
    page,
  }) => {
    await signInAsSeedAdmin(page, "/");

    await page
      .getByRole("link", { exact: true, name: "Contact messages" })
      .click();
    await expect(page).toHaveURL(/\/contact-messages$/u);
    await expect(
      page.getByRole("heading", {
        exact: true,
        level: 1,
        name: "Contact messages",
      })
    ).toBeVisible();

    const fromReader = page.getByRole("row").filter({
      has: page.getByRole("link", {
        exact: true,
        name: CONTACT_INBOX_FROM_READER.subject,
      }),
    });

    await expect(
      fromReader.getByRole("link", {
        name: CONTACT_INBOX_FROM_READER.senderName,
      })
    ).toBeVisible();
    await expect(
      fromReader.getByRole("cell", {
        exact: true,
        name: CONTACT_INBOX_FROM_READER.replyToEmail,
      })
    ).toBeVisible();
    await expect(fromReader.getByText("Unhandled")).toBeVisible();

    // A guest's message names nobody, and one with no subject is still opened
    // by its own link.
    const fromGuest = page.getByRole("row").filter({
      has: page.getByRole("cell", {
        exact: true,
        name: CONTACT_INBOX_FROM_GUEST.replyToEmail,
      }),
    });

    await expect(fromGuest.getByText("Guest", { exact: true })).toBeVisible();
    await expect(
      fromGuest.getByRole("link", { exact: true, name: "No subject" })
    ).toBeVisible();

    await selectOption(
      page,
      page.getByRole("combobox", { name: "Status" }),
      "Handled"
    );
    await page.getByRole("button", { name: "Apply" }).click();

    await expect(page).toHaveURL(/[?&]status=handled/u);
    await expect(
      page.getByRole("link", {
        exact: true,
        name: CONTACT_INBOX_HANDLED.subject,
      })
    ).toBeVisible();
    await expect(
      page.getByRole("link", {
        exact: true,
        name: CONTACT_INBOX_FROM_READER.subject,
      })
    ).toHaveCount(0);

    await page.getByRole("link", { name: "Reset" }).click();
    await expect(page).toHaveURL(/\/contact-messages$/u);
  });

  test("staff find a message by its reference however it is spelled, and are told when none has it", async ({
    page,
  }) => {
    await signInAsSeedAdmin(page, "/contact-messages");

    const fromReader = page.getByRole("link", {
      exact: true,
      name: CONTACT_INBOX_FROM_READER.subject,
    });

    const handled = page.getByRole("link", {
      exact: true,
      name: CONTACT_INBOX_HANDLED.subject,
    });

    await expect(handled).toBeVisible();

    await findByReference(
      page,
      CONTACT_INBOX_FROM_READER.reference.toLowerCase().replace("-", " ")
    );

    await expect(page).toHaveURL(/[?&]reference=/u);
    await expect(fromReader).toBeVisible();
    await expect(handled).toHaveCount(0);

    await findByReference(page, "ZZZZZ-ZZZZZ");

    await expect(
      page.getByText(
        "No message has this reference. Check it against the one the reader was given."
      )
    ).toBeVisible();
    await expect(fromReader).toHaveCount(0);
  });

  test("a signed-in sender's message leads to what they bought and what opens for them, and a guest's to no account", async ({
    page,
  }) => {
    await signInAsSeedAdmin(
      page,
      `/contact-messages/${CONTACT_INBOX_FROM_READER.publicId}`
    );

    await expect(
      page
        .getByRole("definition")
        .getByText(CONTACT_INBOX_FROM_READER.reference, { exact: true })
    ).toBeVisible();
    await expect(
      page.getByText(
        `The mail includes the reference ${CONTACT_INBOX_FROM_READER.reference}, so the answer does not have to repeat it.`
      )
    ).toBeVisible();

    const draft = "Let me look at your purchases.";
    const field = page.getByRole("textbox", { name: "Answer" });
    await fillField(field, draft);

    const [reader] = await Promise.all([
      page.waitForEvent("popup"),
      page
        .getByRole("link", { exact: true, name: "Open the reader's page" })
        .click(),
    ]);

    await expect(reader).toHaveURL(
      new RegExp(`/readers/${CONTACT_INBOX_FROM_READER.senderPublicId}$`, "u")
    );
    await Promise.all(
      ["Purchases", "Access tickets", "Free if you wait"].map((name) =>
        expect(
          reader.getByRole("heading", { exact: true, level: 2, name })
        ).toBeVisible()
      )
    );
    await reader.close();

    // Looking the reader up costs staff nothing they had written.
    await expect(field).toHaveValue(draft);

    await page.goto(`/contact-messages/${CONTACT_INBOX_FROM_GUEST.publicId}`);

    await expect(
      page.getByText("A reader with the same reply-to address", {
        exact: false,
      })
    ).toBeVisible();
    await expect(
      page.getByRole("main").locator('a[href^="/readers/"]')
    ).toHaveCount(0);
  });

  test("staff open a message, see the address to answer at, and mark it handled", async ({
    page,
  }) => {
    await signInAsSeedAdmin(page, "/contact-messages");

    await page
      .getByRole("link", {
        exact: true,
        name: CONTACT_INBOX_FROM_READER.subject,
      })
      .click();

    await expect(page).toHaveURL(
      new RegExp(
        `/contact-messages/${CONTACT_INBOX_FROM_READER.publicId}$`,
        "u"
      )
    );
    await expect(
      page.getByRole("heading", {
        exact: true,
        level: 1,
        name: "Contact message",
      })
    ).toBeVisible();

    const message = page.getByRole("definition");
    await expect(
      message.getByText("The second episode of Seed Series 001 will not open")
    ).toBeVisible();
    await expect(
      message.getByRole("link", {
        name: CONTACT_INBOX_FROM_READER.replyToEmail,
      })
    ).toHaveAttribute(
      "href",
      `mailto:${CONTACT_INBOX_FROM_READER.replyToEmail}`
    );
    await expect(
      message.getByRole("link", { name: CONTACT_INBOX_FROM_READER.senderName })
    ).toBeVisible();
    await expect(message.getByText("Unhandled")).toBeVisible();

    await page
      .getByRole("button", { exact: true, name: "Mark handled" })
      .click();

    await expect(
      page.getByText("The message has been marked handled.")
    ).toBeVisible();
    await expect(message.getByText("Handled", { exact: true })).toBeVisible();
    await expect(
      page.getByRole("button", { exact: true, name: "Mark handled" })
    ).toHaveCount(0);

    await page.getByRole("button", { exact: true, name: "Reopen" }).click();

    await expect(message.getByText("Unhandled")).toBeVisible();
    await expect(
      page.getByRole("button", { exact: true, name: "Mark handled" })
    ).toBeVisible();
  });

  test("staff read the exchange under a message, each reply named by the address it came from", async ({
    page,
  }) => {
    await signInAsSeedAdmin(
      page,
      `/contact-messages/${CONTACT_INBOX_HANDLED.publicId}`
    );

    const exchange = page.getByRole("list").filter({
      has: page.getByText(`Reply from ${CONTACT_INBOX_HANDLED.replyFromEmail}`),
    });

    await expect(exchange.getByRole("listitem")).toHaveText([
      new RegExp(
        `^Answer from ${SEED_ADMIN.name}.*${CONTACT_INBOX_HANDLED.answer}$`,
        "u"
      ),
      new RegExp(
        `^Reply from ${CONTACT_INBOX_HANDLED.replyFromEmail}.*${CONTACT_INBOX_HANDLED.reply}$`,
        "u"
      ),
    ]);
  });

  test("staff answer a message from its page, see it under the message handled, and the reader is mailed it", async ({
    page,
  }) => {
    const answer =
      "We do: search for Publira Reader in your phone's app store.";

    await clearMessagesTo(CONTACT_INBOX_FROM_GUEST.replyToEmail);
    await signInAsSeedAdmin(
      page,
      `/contact-messages/${CONTACT_INBOX_FROM_GUEST.publicId}`
    );

    const message = page.getByRole("definition");
    await expect(message.getByText("Unhandled")).toBeVisible();
    await expect(
      page.getByText("Nobody has answered this message yet.")
    ).toBeVisible();
    // The page says where the answer goes and where the reply comes back.
    await expect(
      page.getByText(
        `The answer is mailed to ${CONTACT_INBOX_FROM_GUEST.replyToEmail} and marks the message handled. When the reader writes back, the reply reaches your own account's email address.`,
        { exact: false }
      )
    ).toBeVisible();

    const field = page.getByRole("textbox", { name: "Answer" });
    await fillField(field, answer);
    await page
      .getByRole("button", { exact: true, name: "Send answer" })
      .click();

    await expect(
      page.getByText(
        "The answer has been saved and will be mailed to the reader."
      )
    ).toBeVisible();

    const entry = page
      .getByRole("listitem")
      .filter({ hasText: `Answer from ${SEED_ADMIN.name}` });

    await expect(entry).toContainText(answer);
    await expect(message.getByText("Handled", { exact: true })).toBeVisible();
    await expect(
      page.getByText("Nobody has answered this message yet.")
    ).toHaveCount(0);
    await expect(field).toHaveValue("");

    // Stored without a reference, the message is given one by its first answer.
    const reference = message.getByText(/^[0-9A-Z]{5}-[0-9A-Z]{5}$/u);
    await expect(reference).toBeVisible();

    const mail = await waitForMessageTo(CONTACT_INBOX_FROM_GUEST.replyToEmail);
    expect(mail.subject).toMatch(/^Re: /u);
    expect(mail.text).toContain(answer);
    expect(mail.text).toContain(await reference.textContent());

    // The inbox marks the message answered.
    await page
      .getByRole("link", { exact: true, name: "Back to contact messages" })
      .first()
      .click();
    await expect(page).toHaveURL(/\/contact-messages$/u);

    const answered = page.getByRole("row").filter({
      has: page.getByRole("cell", {
        exact: true,
        name: CONTACT_INBOX_FROM_GUEST.replyToEmail,
      }),
    });

    await expect(answered.getByText("Answered")).toBeVisible();
  });
});
