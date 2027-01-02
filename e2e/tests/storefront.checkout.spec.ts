import { randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";
import type { Locator, Page } from "@playwright/test";

import { seriesFormFields, signInAsAdmin } from "../src/admin";
import { applyScenarioSql, querySql, quoteSqlLiteral } from "../src/db";
import { uploadEpisodePages } from "../src/episode-pages";
import { fillField } from "../src/forms";
import { recordIssuedSessionCookies } from "../src/known-secrets";
import {
  shownWebhookUrl,
  takePaymentsThroughPayjpFirst,
  takePaymentsThroughStripe,
} from "../src/payment-providers";
import { revalidateAdminTags, tenantSeriesTag } from "../src/revalidate";
import {
  EPISODE_RENTALS_ADMIN,
  EPISODE_RENTALS_CAMPAIGN,
  EPISODE_RENTALS_CREATOR,
  EPISODE_RENTALS_EPISODE,
  EPISODE_RENTALS_LATER_EPISODES,
  EPISODE_RENTALS_NEIGHBOUR_CODE,
  EPISODE_RENTALS_READERS,
  EPISODE_RENTALS_SCENARIO,
  EPISODE_RENTALS_SERIES,
  EPISODE_RENTALS_TENANT,
  EPISODE_RENTALS_TIP,
  EPISODE_RENTALS_VOLUME,
  episodeRentalPath,
  episodeRentalsSeriesPath,
} from "../src/scenarios/episode-rentals";
import { apiServerLogLines } from "../src/server-log";
import { fillLoginForm } from "../src/session";
import { signInAsMember } from "../src/storefront";
import { registerStripeWebhook } from "../src/stripe";
import {
  STRIPE_BASE_URL,
  WEB_ADMIN_RENTALS_BASE_URL,
  WEB_STOREFRONT_RENTALS_BASE_URL,
} from "../src/urls";
import {
  episodeBody,
  episodePageImage,
  lockedMessage,
  turnToEndPage,
} from "../src/viewer";
import {
  subscribeWebhookReceiver,
  webhookReceiverDeliveries,
} from "../src/webhook-receiver";

/**
 * Readers buying through Stripe Checkout, against the stack's stand-in for
 * Stripe. Purchases are notified through an endpoint on an API version other
 * than the one the server's client sends, as Stripe renders an event in the
 * version of the endpoint it delivers it to.
 */

/**
 * The API version the tenant's Stripe endpoint is created on: one of an
 * earlier release train than the one stripe-go pins, which the install still
 * reads, as an account opened before the SDK moved sends.
 */
const READ_API_VERSION = "2025-03-31.basil";

/**
 * A Stripe API version from before Stripe named release trains, which the
 * install reads none of.
 */
const UNREAD_API_VERSION = "2024-06-20";

/**
 * Pay on the stand-in's checkout page, which is headed by what was sold and
 * shows the total.
 */
const payOnCheckoutPage = async (
  page: Page,
  heading: string,
  amount: string
) => {
  await page.waitForURL(`${STRIPE_BASE_URL}/checkout/**`);
  await expect(page.getByRole("heading", { name: heading })).toBeVisible();
  await expect(page.getByText(amount, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Pay" }).click();
};

/** Pay, and come back to the storefront page `path` names. */
const pay = async (
  page: Page,
  heading: string,
  amount: string,
  path: string
) => {
  await payOnCheckoutPage(page, heading, amount);

  await page.waitForURL(
    (url) =>
      url.origin === new URL(WEB_STOREFRONT_RENTALS_BASE_URL).origin &&
      url.pathname.endsWith(path) &&
      url.searchParams.get("checkout") === "success"
  );
};

/**
 * What the episode says to a reader back from paying, once it names the amount.
 * That part streams in after the rest, so it is looked for inside the notice
 * for the reason {@link episodeBody} gives.
 */
const paidNotice = (page: Page) =>
  page.getByRole("status").filter({ hasText: "Amount paid" });

/** The episode's first page drawn, which only a reader it is open to sees. */
const expectEpisodeOpen = async (page: Page, title: string) => {
  await expect(episodePageImage(page, title, 1)).toBeVisible();
  await expect(lockedMessage(page)).toHaveCount(0);
};

/** Open one of the series' episodes and find it readable. */
const openEpisode = async (
  page: Page,
  episode: { publicId: string; title: string }
) => {
  await page.goto(
    `${WEB_STOREFRONT_RENTALS_BASE_URL}${episodeRentalsSeriesPath}/episodes/${episode.publicId}`
  );
  await expectEpisodeOpen(page, episode.title);
};

/**
 * Pay on the stand-in's checkout page, which names what the gate sold, and
 * come back to the episode with its body drawn.
 */
const payAndReturn = async (page: Page, lineItem: string, amount: string) => {
  await pay(page, lineItem, amount, episodeRentalPath);
  await expectEpisodeOpen(page, EPISODE_RENTALS_EPISODE.title);
};

/** The volume's card on the series page. */
const volumeCard = (page: Page) =>
  page.getByRole("article").filter({
    has: page.getByRole("heading", { name: EPISODE_RENTALS_VOLUME.title }),
  });

/**
 * Press `buy` on the series page as a guest, and find the sign-in page saying
 * nothing of a session, which a guest never had.
 */
const expectPlainSignIn = async (page: Page, buy: Locator) => {
  await page.goto(
    `${WEB_STOREFRONT_RENTALS_BASE_URL}${episodeRentalsSeriesPath}`
  );
  await buy.click();

  await page.waitForURL((url) => url.pathname.endsWith("/login"));
  await expect(page.getByLabel(/Email address/u)).toBeVisible();
  await expect(page).not.toHaveURL(/reason=/u);
  await expect(page.getByText("Your session has expired")).toHaveCount(0);
};

/**
 * What the series page says to a reader the provider has just sent back. The
 * stand-in delivers the webhook first, so the purchase is recorded by then.
 */
const PURCHASE_COMPLETE =
  "Your purchase is complete. The episodes are ready to read.";

/**
 * Find the notice a return from the payment page is worded in, and find it
 * said once: the address holds the page's path alone, and a reload says
 * nothing.
 */
const expectNoticeOnce = async (page: Page, notice: string, path: string) => {
  await expect(page.getByText(notice)).toBeVisible();
  await expect(page).toHaveURL(`${WEB_STOREFRONT_RENTALS_BASE_URL}${path}`);

  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByText(notice)).toHaveCount(0);
};

/** How every page writes the end of the campaign on episode 4. */
const CAMPAIGN_UNTIL = "Sale until Mon, Mar 30, 3:00 PM";

/** The row that links to `title` in the list or panel `scope` holds. */
const episodeRow = (page: Page, title: string) =>
  page.getByRole("listitem").filter({ hasText: title });

/** The reader's library card for the episode, which the sale made readable. */
const libraryCard = async (page: Page) => {
  await page.goto(`${WEB_STOREFRONT_RENTALS_BASE_URL}/my/library`);

  const card = page
    .getByRole("article")
    .filter({ hasText: EPISODE_RENTALS_SERIES.title });

  await expect(card.getByText("Readable")).toBeVisible();
  await expect(
    card.getByRole("term").filter({ hasText: "Type" })
  ).toBeVisible();

  return card;
};

/** The code field of the gate or the series page, opened from its disclosure. */
const applyCode = async (scope: Locator | Page, typed: string) => {
  await scope.locator("summary").filter({ hasText: "Promotion code" }).click();
  await scope.getByRole("textbox", { name: "Promotion code" }).fill(typed);
  await scope.getByRole("button", { exact: true, name: "Apply" }).click();
};

/**
 * The month the reader `publicId` last bought in, in the tenant's UTC: the
 * month the royalties screen counts that sale in.
 */
const lastPurchasePeriod = (publicId: string): string =>
  querySql(`
    SELECT to_char(p.purchased_at AT TIME ZONE 'UTC', 'YYYY-MM')
    FROM purchases p
    JOIN users u ON u.id = p.user_id
    WHERE u.public_id = ${quoteSqlLiteral(publicId)}
    ORDER BY p.purchased_at DESC
    LIMIT 1;
  `);

/**
 * A month's sales on the royalties screen, which every credited sale adds its
 * basis to. The screen opens on the oldest month still open, so the month is
 * named.
 */
const monthSales = async (admin: Page, period: string): Promise<number> => {
  await admin.goto(`${WEB_ADMIN_RENTALS_BASE_URL}/royalties?period=${period}`);

  const sales = admin
    .locator("dt")
    .filter({ hasText: /^Sales$/u })
    .locator("xpath=following-sibling::dd[1]");

  await expect(sales).toBeVisible();

  const text = await sales.textContent();

  return Number((text ?? "").replaceAll(/\D/gu, ""));
};

/** How many purchases the reader `publicId` holds. */
const purchaseCount = (publicId: string): number =>
  Number(
    querySql(`
      SELECT count(*)
      FROM purchases p
      JOIN users u ON u.id = p.user_id
      WHERE u.public_id = ${quoteSqlLiteral(publicId)};
    `)
  );

/** Apart for each run, since the receiver keeps what it was sent. */
const RECEIVER_NAME = randomUUID();

test.describe.configure({ mode: "serial" });

test.describe("web-storefront checkout", () => {
  /** The key of the account `beforeAll` took the tenant's payments through. */
  let stripeSecretKey: string | undefined;

  test.beforeAll(async ({ browser }) => {
    applyScenarioSql(EPISODE_RENTALS_SCENARIO);
    // The seed writes the series back without the console, which would go on
    // showing it as a previous attempt of the group saved it.
    await revalidateAdminTags([
      tenantSeriesTag(
        EPISODE_RENTALS_TENANT.id,
        EPISODE_RENTALS_SERIES.publicId
      ),
    ]);

    // The pages are what proves the checkout opened an episode.
    for (const { publicId } of [
      EPISODE_RENTALS_EPISODE,
      ...EPISODE_RENTALS_LATER_EPISODES,
    ]) {
      uploadEpisodePages(publicId);
    }

    const page = await browser.newPage();

    try {
      // A live-mode key, because the royalties count no test purchase.
      stripeSecretKey = await takePaymentsThroughStripe(
        page,
        WEB_ADMIN_RENTALS_BASE_URL,
        {
          admin: EPISODE_RENTALS_ADMIN,
          liveMode: true,
          webhookApiVersion: READ_API_VERSION,
        }
      );
      await subscribeWebhookReceiver(
        page,
        WEB_ADMIN_RENTALS_BASE_URL,
        RECEIVER_NAME,
        "Tip received"
      );
    } finally {
      await page.close();
    }
  });

  test.afterAll(() => {
    applyScenarioSql(EPISODE_RENTALS_SCENARIO);
  });

  test("a reader rents the episode at the gate, reads it, and sees the time left in the library", async ({
    page,
  }) => {
    await signInAsMember(
      page,
      EPISODE_RENTALS_READERS.renter,
      episodeRentalPath,
      WEB_STOREFRONT_RENTALS_BASE_URL
    );

    await expect(lockedMessage(page)).toBeVisible();
    // The tenant holds no promotion code yet, so the gate offers no field.
    await expect(
      page.getByRole("textbox", { name: "Promotion code" })
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Buy for ¥300" })
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Rent for 48 hours (¥100)" })
      .click();

    await payAndReturn(
      page,
      `${EPISODE_RENTALS_EPISODE.title} (rental, 48 hours)`,
      "¥100"
    );
    await expect(page.getByText("Rented", { exact: true })).toBeVisible();
    await expect(page.getByText(/^Readable until /u)).toBeVisible();

    const card = await libraryCard(page);
    await expect(
      card.getByRole("definition").filter({ hasText: "Rental" })
    ).toBeVisible();
    await expect(
      card.getByText(/^(?:47 hr \d+ min|48 hr) left$/u)
    ).toBeVisible();
  });

  test("a reader who leaves the checkout page comes back to the gate with nothing bought", async ({
    page,
  }) => {
    await signInAsMember(
      page,
      EPISODE_RENTALS_READERS.checkoutLeaver,
      episodeRentalPath,
      WEB_STOREFRONT_RENTALS_BASE_URL
    );

    await page.getByRole("button", { name: "Buy for ¥300" }).click();
    await page.waitForURL(`${STRIPE_BASE_URL}/checkout/**`);
    await expect(
      page.getByRole("heading", { name: EPISODE_RENTALS_EPISODE.title })
    ).toBeVisible();
    await page.getByRole("link", { name: "Cancel" }).click();

    await page.waitForURL(
      (url) =>
        url.origin === new URL(WEB_STOREFRONT_RENTALS_BASE_URL).origin &&
        url.pathname.endsWith(episodeRentalPath) &&
        url.searchParams.get("checkout") === "cancelled"
    );
    await expectNoticeOnce(
      page,
      "The purchase was cancelled. You have not been charged.",
      episodeRentalPath
    );
    await expect(lockedMessage(page)).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Buy for ¥300" })
    ).toBeVisible();
    expect(purchaseCount(EPISODE_RENTALS_READERS.checkoutLeaver.publicId)).toBe(
      0
    );
  });

  test("a reader buys the permanent copy at the gate, reads it, and finds it in the library", async ({
    page,
  }) => {
    await signInAsMember(
      page,
      EPISODE_RENTALS_READERS.buyer,
      episodeRentalPath,
      WEB_STOREFRONT_RENTALS_BASE_URL
    );

    await page.getByRole("button", { name: "Buy for ¥300" }).click();

    await payAndReturn(page, EPISODE_RENTALS_EPISODE.title, "¥300");

    const card = await libraryCard(page);
    await expect(
      card.getByRole("definition").filter({ hasText: "Purchase" })
    ).toBeVisible();
    await expect(card.getByText("No expiry")).toBeVisible();
  });

  test("a reader tips the Authors at the end of an episode, is thanked, and finds the tip in the library", async ({
    page,
  }) => {
    await signInAsMember(
      page,
      EPISODE_RENTALS_READERS.tipper,
      episodeRentalPath,
      WEB_STOREFRONT_RENTALS_BASE_URL
    );

    const control = page.getByRole("button", { name: "Tip the Authors" });

    expect(await turnToEndPage(page, control)).toBe(true);
    await control.click();

    const dialog = page.getByRole("dialog", { name: "Tip the Authors" });

    await expect(dialog).toContainText(`To ${EPISODE_RENTALS_CREATOR.name}`);
    await Promise.all(
      EPISODE_RENTALS_TIP.amounts.map((name) =>
        expect(dialog.getByRole("button", { name })).toBeVisible()
      )
    );
    await dialog.getByRole("button", { name: "¥1,000" }).click();

    await payOnCheckoutPage(
      page,
      `Tip for the Authors of ${EPISODE_RENTALS_EPISODE.title}`,
      "¥1,000"
    );

    await expect(
      page.getByText(
        "Thank you for your tip. It goes to the Authors of this episode."
      )
    ).toBeVisible();
    // The notice is said once, so a reload or a shared link thanks nobody.
    await expect(page).toHaveURL(
      `${WEB_STOREFRONT_RENTALS_BASE_URL}${episodeRentalPath}`
    );

    const card = page.getByRole("article").filter({ hasText: "¥1,000" });

    // The webhook records the tip, and the library reads it once it has.
    await expect(async () => {
      await page.goto(`${WEB_STOREFRONT_RENTALS_BASE_URL}/my/library`);
      await expect(card).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 30_000 });
    await expect(
      card.getByRole("definition").filter({ hasText: "Tip" })
    ).toBeVisible();
    await expect(
      card.getByRole("term").filter({ hasText: "Expires" })
    ).toHaveCount(0);
    await expect(card.getByText("Expired")).toHaveCount(0);

    await expect
      .poll(
        async () => {
          const deliveries = await webhookReceiverDeliveries(RECEIVER_NAME);

          return deliveries.length;
        },
        { timeout: 60_000 }
      )
      .toBe(1);
    const received = await webhookReceiverDeliveries(RECEIVER_NAME);

    expect(
      received.map(({ body, event, verified }) => ({
        creators: body.data.creator_public_ids,
        episode: body.data.episode_public_id,
        price: body.data.price,
        event,
        verified,
      }))
    ).toEqual([
      {
        creators: [EPISODE_RENTALS_CREATOR.publicId],
        episode: EPISODE_RENTALS_EPISODE.publicId,
        event: "tip.received",
        price: 1000,
        verified: true,
      },
    ]);
  });

  test("a reader sees an episode's campaign price and its end, buys it at that price, and finds what they paid in the library", async ({
    page,
  }) => {
    const { episode } = EPISODE_RENTALS_CAMPAIGN;
    const [, third] = EPISODE_RENTALS_LATER_EPISODES;
    await signInAsMember(
      page,
      EPISODE_RENTALS_READERS.campaignBuyer,
      episodeRentalsSeriesPath,
      WEB_STOREFRONT_RENTALS_BASE_URL
    );

    // The series lists the campaign price beside the regular one, and the
    // episode without a campaign at its own price, as before.
    const campaignRow = episodeRow(page, episode.title);
    await expect(campaignRow.getByText("¥150", { exact: true })).toBeVisible();
    await expect(campaignRow.getByText("Regular price ¥200")).toBeAttached();
    await expect(campaignRow.getByText(CAMPAIGN_UNTIL)).toBeVisible();
    const regularRow = episodeRow(page, third.title);
    await expect(regularRow.getByText("¥200", { exact: true })).toBeVisible();
    await expect(regularRow.getByText(/^Sale until/u)).toHaveCount(0);

    // So does the link to it from the episode before it.
    await page.goto(
      `${WEB_STOREFRONT_RENTALS_BASE_URL}${episodeRentalsSeriesPath}/episodes/${third.publicId}`
    );
    await expect(
      episodeRow(page, episode.title).getByText(CAMPAIGN_UNTIL)
    ).toBeVisible();

    const path = `${episodeRentalsSeriesPath}/episodes/${episode.publicId}`;
    await page.goto(`${WEB_STOREFRONT_RENTALS_BASE_URL}${path}`);
    await expect(lockedMessage(page)).toBeVisible();
    await expect(episodeBody(page).getByText(CAMPAIGN_UNTIL)).toBeVisible();
    await page.getByRole("button", { name: "Buy for ¥150" }).click();

    await pay(page, episode.title, "¥150", path);
    await expectEpisodeOpen(page, episode.title);
    await expect(
      page.getByText(
        "You pay the price the payment page showed. If a campaign had ended by the time you started the purchase, that is the regular price."
      )
    ).toBeVisible();
    await page.getByRole("link", { name: "See what you paid" }).click();

    await page.waitForURL("**/my/library");
    const card = await libraryCard(page);
    await expect(card.getByText("¥150")).toBeVisible();
  });

  test("a guest who presses a purchase button on the series page signs in without being told a session expired, and comes back to it", async ({
    page,
  }) => {
    await expectPlainSignIn(
      page,
      volumeCard(page).getByRole("link", { name: "Buy volume" })
    );
    await expectPlainSignIn(
      page,
      page.getByRole("link", { name: /^Buy remaining episodes/u })
    );

    await fillLoginForm(page, EPISODE_RENTALS_READERS.volumeBuyer);
    await page.waitForURL((url) =>
      url.pathname.endsWith(episodeRentalsSeriesPath)
    );
    await recordIssuedSessionCookies(await page.context().cookies());
    await expect(
      page.getByRole("button", { name: /^Buy remaining episodes/u })
    ).toBeVisible();
  });

  test("a reader buys a volume from the series page, and every episode in it opens", async ({
    page,
  }) => {
    const [second, third, fourth] = EPISODE_RENTALS_LATER_EPISODES;
    await signInAsMember(
      page,
      EPISODE_RENTALS_READERS.volumeBuyer,
      episodeRentalsSeriesPath,
      WEB_STOREFRONT_RENTALS_BASE_URL
    );

    const volume = volumeCard(page);
    await expect(volume.getByText("2 episodes")).toBeVisible();
    await expect(volume.getByText("¥350")).toBeVisible();
    await volume.getByRole("button", { name: "Buy volume" }).click();

    await pay(
      page,
      EPISODE_RENTALS_VOLUME.title,
      "¥350",
      episodeRentalsSeriesPath
    );
    await expect(page.getByText(PURCHASE_COMPLETE)).toBeVisible();
    await expect(
      volume.getByText("You own every episode in this volume")
    ).toBeVisible();
    await expect(
      volume.getByRole("button", { name: "Buy volume" })
    ).toHaveCount(0);
    // The list stops quoting a price for what the volume held, and goes on
    // quoting one for the rest.
    const secondRow = episodeRow(page, second.title);
    const thirdRow = episodeRow(page, third.title);

    await expect(
      secondRow.getByText("Purchased", { exact: true })
    ).toBeVisible();
    await expect(secondRow.getByText("¥200", { exact: true })).toHaveCount(0);
    await expect(
      thirdRow.getByText("Purchased", { exact: true })
    ).toBeVisible();
    await expect(thirdRow.getByText("¥200", { exact: true })).toHaveCount(0);
    await expect(
      episodeRow(page, fourth.title).getByText("¥150", { exact: true })
    ).toBeVisible();
    // The rest of the series no longer counts the two episodes the volume
    // holds: 300 yen for the first and the 150 episode 4 sells for under its
    // campaign, less 10%.
    await expect(
      page.getByRole("button", { name: "Buy remaining episodes (2) for ¥405" })
    ).toBeVisible();

    await openEpisode(page, second);
    // The page's own line, and under the pages the next episode, which the
    // volume holds as well.
    await expect(page.getByText("Readable with no expiry")).toBeVisible();
    await expect(
      episodeRow(page, third.title).getByText("Purchased", { exact: true })
    ).toBeVisible();
    await openEpisode(page, third);
    await page.goto(
      `${WEB_STOREFRONT_RENTALS_BASE_URL}${episodeRentalsSeriesPath}/episodes/${fourth.publicId}`
    );
    await expect(lockedMessage(page)).toBeVisible();

    const card = await libraryCard(page);
    await expect(
      card.getByRole("link", { name: EPISODE_RENTALS_VOLUME.title })
    ).toBeVisible();
    await expect(card.getByRole("link", { name: "Open series" })).toBeVisible();
  });

  test("a reader buys every remaining episode at the discount the admin set, and each one opens", async ({
    browser,
    page,
  }) => {
    const admin = await browser.newPage();

    try {
      await signInAsAdmin(
        admin,
        EPISODE_RENTALS_ADMIN,
        episodeRentalsSeriesPath,
        WEB_ADMIN_RENTALS_BASE_URL
      );
      const { bundleDiscountPercent } = seriesFormFields(admin);
      // A revalidated tag is served stale once while it refreshes, so the
      // first load of a retry can still show what the last attempt saved.
      await expect(async () => {
        await admin.reload();
        await expect(bundleDiscountPercent).toHaveValue("10", {
          timeout: 2000,
        });
      }).toPass({ timeout: 30_000 });
      await fillField(bundleDiscountPercent, "25");
      await admin.getByRole("button", { name: "Update series" }).click();
      await expect(admin.getByText("Series updated.")).toBeVisible({
        timeout: 30_000,
      });
      await expect(bundleDiscountPercent).toHaveValue("25");
    } finally {
      await admin.close();
    }

    await signInAsMember(
      page,
      EPISODE_RENTALS_READERS.remainderBuyer,
      episodeRentalsSeriesPath,
      WEB_STOREFRONT_RENTALS_BASE_URL
    );

    // 300 yen for the first episode, 200 for the next two, and 150 for the
    // fourth under its campaign, less 25% and rounded down.
    await expect(
      page.getByText("25% off the ¥850 they cost one by one")
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Buy remaining episodes (4) for ¥637" })
      .click();

    await pay(page, "4 items", "¥637", episodeRentalsSeriesPath);
    await expectNoticeOnce(page, PURCHASE_COMPLETE, episodeRentalsSeriesPath);
    await expect(
      page.getByRole("button", { name: /^Buy remaining episodes/u })
    ).toHaveCount(0);
    await expect(
      volumeCard(page).getByText("You own every episode in this volume")
    ).toBeVisible();

    const [second, third, fourth] = EPISODE_RENTALS_LATER_EPISODES;
    await openEpisode(page, EPISODE_RENTALS_EPISODE);
    await openEpisode(page, second);
    await openEpisode(page, third);
    await openEpisode(page, fourth);

    const card = await libraryCard(page);
    await expect(
      card.getByRole("link", { name: "Remaining episodes (4)" })
    ).toBeVisible();

    const bought = card.getByRole("list").getByRole("link");
    await expect(bought).toHaveText([
      `#1 ${EPISODE_RENTALS_EPISODE.title}`,
      `#2 ${second.title}`,
      `#3 ${third.title}`,
      `#4 ${fourth.title}`,
    ]);
    await bought.last().click();
    await expectEpisodeOpen(page, fourth.title);
  });

  test.describe("with a promotion code", () => {
    /** A new spelling each run, which a retry can create again. */
    const code = `HALF${randomUUID().replaceAll("-", "").slice(0, 8).toUpperCase()}`;

    test.beforeAll(async ({ browser }) => {
      const admin = await browser.newPage();

      try {
        await signInAsAdmin(
          admin,
          EPISODE_RENTALS_ADMIN,
          "/promotion-codes/new",
          WEB_ADMIN_RENTALS_BASE_URL
        );
        await fillField(admin.getByRole("textbox", { name: /^Code/u }), code);
        await fillField(
          admin.getByRole("spinbutton", { name: /Percentage/u }),
          "50"
        );
        await admin
          .getByRole("radio", { exact: true, name: "Whole catalog" })
          .click();
        await admin
          .getByRole("button", { exact: true, name: "Create promotion code" })
          .click();
        await expect(admin).toHaveURL(/\/promotion-codes\?code=[0-9a-f-]{36}/u);
      } finally {
        await admin.close();
      }
    });

    test("a reader applies the admin's code at the gate, pays the discounted price, and the royalties credit the price before it", async ({
      browser,
      page,
    }) => {
      const admin = await browser.newPage();

      try {
        await signInAsAdmin(
          admin,
          EPISODE_RENTALS_ADMIN,
          "/royalties",
          WEB_ADMIN_RENTALS_BASE_URL
        );

        // The month it is now in the tenant's zone, UTC.
        const periodBefore = Temporal.Now.plainDateISO("UTC")
          .toPlainYearMonth()
          .toString();

        const salesBefore = await monthSales(admin, periodBefore);

        await signInAsMember(
          page,
          EPISODE_RENTALS_READERS.codeBuyer,
          episodeRentalPath,
          WEB_STOREFRONT_RENTALS_BASE_URL
        );
        await expect(
          page.getByRole("button", { name: "Buy for ¥300" })
        ).toBeVisible();

        // Typed in lower case, which the code is matched without regard to.
        await applyCode(episodeBody(page), code.toLowerCase());
        await expect(
          episodeBody(page).getByText(`Code ${code.toLowerCase()} applied.`)
        ).toBeVisible();
        const buy = page.getByRole("button", { name: /^Buy for ¥150/u });
        await expect(buy).toBeVisible();
        await expect(buy.locator("s")).toHaveText("Price before the code ¥300");
        await expect(
          page.getByRole("button", { name: /^Rent for 48 hours \(¥50\)/u })
        ).toBeVisible();

        // The code is kept in the URL, so a reload quotes it again.
        await expect(page).toHaveURL(/[?&]promotion_code=/u);
        await page.reload();
        await expect(buy).toBeVisible();

        await buy.click();
        await page.waitForURL(`${STRIPE_BASE_URL}/checkout/**`);
        // The checkout already carries the code's discount, so the payment
        // page offers no code input of its own.
        await expect(page.getByLabel("Add promotion code")).toHaveCount(0);
        await payAndReturn(page, EPISODE_RENTALS_EPISODE.title, "¥150");
        const notice = paidNotice(page);
        await expect(notice).toBeVisible();
        await expect(
          notice.getByText("Your purchase is complete.", { exact: true })
        ).toBeVisible();
        await expect(
          notice.getByText(`Code ${code}`, { exact: true })
        ).toBeVisible();

        const card = await libraryCard(page);
        await expect(card.getByText("¥150", { exact: true })).toBeVisible();
        await expect(card.locator("s")).toHaveText(
          "Price before the code ¥300"
        );
        await expect(
          card.getByText(`Code ${code}`, { exact: true })
        ).toBeVisible();

        // The Author is paid on the 300 yen the episode sells for, not the
        // 150 the reader paid. The sale counts in the month it was made in,
        // which is a month that had sold nothing yet when the run crossed into
        // it after `salesBefore` was read.
        const salePeriod = lastPurchasePeriod(
          EPISODE_RENTALS_READERS.codeBuyer.publicId
        );

        const salesBeforeInSalePeriod =
          salePeriod === periodBefore ? salesBefore : 0;

        await expect(async () => {
          expect(await monthSales(admin, salePeriod)).toBe(
            salesBeforeInSalePeriod + 300
          );
        }).toPass({ timeout: 30_000 });
        await expect(
          admin.getByRole("rowheader", { name: EPISODE_RENTALS_CREATOR.name })
        ).toBeVisible();
      } finally {
        await admin.close();
      }
    });

    test("a reader applies the admin's code to the volumes and buys one at the discounted price", async ({
      page,
    }) => {
      await signInAsMember(
        page,
        EPISODE_RENTALS_READERS.volumeCodeBuyer,
        episodeRentalsSeriesPath,
        WEB_STOREFRONT_RENTALS_BASE_URL
      );

      const volume = volumeCard(page);
      await expect(
        volume.getByRole("button", { name: "Buy volume" })
      ).toBeVisible();

      await applyCode(page, code);
      await expect(page.getByText(`Code ${code} applied.`)).toBeVisible();
      const buy = volume.getByRole("button", { name: /^Buy for ¥175/u });
      await expect(buy).toBeVisible();
      await expect(buy.locator("s")).toHaveText("Price before the code ¥350");
      await expect(page).toHaveURL(new RegExp(`promotion_code=${code}`, "u"));

      // A reload quotes the code the URL kept.
      await page.reload();
      await expect(buy).toBeVisible();

      await buy.click();
      await page.waitForURL(`${STRIPE_BASE_URL}/checkout/**`);
      await expect(page.getByLabel("Add promotion code")).toHaveCount(0);
      await pay(
        page,
        EPISODE_RENTALS_VOLUME.title,
        "¥175",
        episodeRentalsSeriesPath
      );
      await expect(page.getByText(PURCHASE_COMPLETE)).toBeVisible();
      await expect(
        volume.getByText("You own every episode in this volume")
      ).toBeVisible();
    });

    test("a reader who enters a code the tenant does not hold is told so, and the prices stay", async ({
      page,
    }) => {
      await signInAsMember(
        page,
        EPISODE_RENTALS_READERS.codeMistyper,
        episodeRentalPath,
        WEB_STOREFRONT_RENTALS_BASE_URL
      );

      await applyCode(episodeBody(page), "NOSUCHCODE");
      await expect(
        episodeBody(page).getByText("This code isn't valid.")
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Buy for ¥300" })
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Rent for 48 hours (¥100)" })
      ).toBeVisible();
      await expect(page).not.toHaveURL(/[?&]promotion_code=/u);
    });

    test("a reader who enters the code a neighbouring tenant issued is told it isn't valid, and the prices stay", async ({
      page,
    }) => {
      await signInAsMember(
        page,
        EPISODE_RENTALS_READERS.codeMistyper,
        episodeRentalPath,
        WEB_STOREFRONT_RENTALS_BASE_URL
      );

      await applyCode(episodeBody(page), EPISODE_RENTALS_NEIGHBOUR_CODE);
      await expect(
        episodeBody(page).getByText("This code isn't valid.")
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Buy for ¥300" })
      ).toBeVisible();
      await expect(page).not.toHaveURL(/[?&]promotion_code=/u);
    });
  });

  test.describe("with a second provider", () => {
    test.beforeAll(async ({ browser }) => {
      const admin = await browser.newPage();

      try {
        await takePaymentsThroughPayjpFirst(
          admin,
          EPISODE_RENTALS_ADMIN,
          WEB_ADMIN_RENTALS_BASE_URL,
          EPISODE_RENTALS_TENANT
        );
      } finally {
        await admin.close();
      }
    });

    test("a reader chooses Stripe over PAY.JP at the gate, pays through Stripe, and the next gate starts on Stripe", async ({
      page,
    }) => {
      const [episode, next] = EPISODE_RENTALS_LATER_EPISODES;

      await signInAsMember(
        page,
        EPISODE_RENTALS_READERS.providerChooser,
        `${episodeRentalsSeriesPath}/episodes/${episode.publicId}`,
        WEB_STOREFRONT_RENTALS_BASE_URL
      );

      await expect(episodeBody(page).getByText("Pay with")).toBeVisible();
      await expect(page.getByRole("radio", { name: "PAY.JP" })).toBeChecked();
      await page.getByRole("radio", { name: "Stripe" }).click();
      await expect(page.getByRole("radio", { name: "Stripe" })).toBeChecked();
      await page.getByRole("button", { name: "Buy for ¥200" }).click();

      await pay(
        page,
        episode.title,
        "¥200",
        `${episodeRentalsSeriesPath}/episodes/${episode.publicId}`
      );
      await expectEpisodeOpen(page, episode.title);

      await page.goto(
        `${WEB_STOREFRONT_RENTALS_BASE_URL}${episodeRentalsSeriesPath}/episodes/${next.publicId}`
      );
      await expect(page.getByRole("radio", { name: "Stripe" })).toBeChecked();
    });
  });

  test.describe("through a Stripe endpoint of an API version the install does not read", () => {
    /**
     * Replaces the tenant's endpoint, as an operator who adds one of another
     * version in Stripe's dashboard does: the same URL, under a signing secret
     * of its own, which the console is given in place of the old one.
     */
    test.beforeAll(async ({ browser }) => {
      if (!stripeSecretKey) {
        throw new Error("the tenant takes no payments through Stripe yet");
      }

      const admin = await browser.newPage();

      try {
        await signInAsAdmin(
          admin,
          EPISODE_RENTALS_ADMIN,
          "/integrations/payment",
          WEB_ADMIN_RENTALS_BASE_URL
        );

        const webhookSecret = await registerStripeWebhook(
          stripeSecretKey,
          await shownWebhookUrl(admin, "stripe"),
          { apiVersion: UNREAD_API_VERSION }
        );

        const card = admin.getByRole("region", { exact: true, name: "Stripe" });
        const signingSecret = card.getByLabel(/^Webhook signing secret/u);

        const change = card
          .locator("div")
          .filter({ has: admin.getByLabel(/^Webhook signing secret/u) })
          .last()
          .getByRole("button", { exact: true, name: "Change" });

        // A stored secret is masked until Change beside it opens it, which a
        // click before the form hydrates does not.
        await expect(async () => {
          if (await change.isVisible()) {
            await change.click();
          }

          await expect(signingSecret).toBeEditable({ timeout: 2000 });
        }).toPass({ timeout: 30_000 });
        await fillField(signingSecret, webhookSecret);
        await card.getByRole("button", { exact: true, name: "Save" }).click();
        await expect(
          admin.getByText("The Stripe settings were saved.")
        ).toBeVisible();
      } finally {
        await admin.close();
      }
    });

    test("a reader's payment is refused for its version, not its signature, and opens nothing", async ({
      page,
    }) => {
      const [, episode] = EPISODE_RENTALS_LATER_EPISODES;
      const reader = EPISODE_RENTALS_READERS.refusedBuyer;
      const path = `${episodeRentalsSeriesPath}/episodes/${episode.publicId}`;

      await signInAsMember(page, reader, path, WEB_STOREFRONT_RENTALS_BASE_URL);
      await page.getByRole("radio", { name: "Stripe" }).click();
      await page.getByRole("button", { name: "Buy for ¥200" }).click();
      await payOnCheckoutPage(page, episode.title, "¥200");

      // The stand-in stops on what the storefront answered the event with.
      await expect(
        page.getByRole("heading", { name: "Webhook refused" })
      ).toBeVisible();
      await expect(page.getByText(/ answered 400\.$/u)).toBeVisible();

      // The server names the event's version as the reason, which is what
      // tells this refusal from one of a signature that does not verify.
      await expect
        .poll(async () => {
          const lines = await apiServerLogLines();

          return lines.some(
            (line) =>
              line.includes("malformed payment webhook") &&
              line.includes(UNREAD_API_VERSION)
          );
        })
        .toBe(true);

      expect(purchaseCount(reader.publicId)).toBe(0);
      await page.goto(`${WEB_STOREFRONT_RENTALS_BASE_URL}${path}`);
      await expect(lockedMessage(page)).toBeVisible();
    });
  });
});
