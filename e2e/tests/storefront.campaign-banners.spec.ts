import { expect, test } from "@playwright/test";

import { SEED_TENANT } from "../src/scenarios/multi-tenant";
import { storefrontPath } from "../src/urls";

/**
 * The three banners `db/seeds/dev/100_campaign_banners.sql` publishes, in the
 * order the operator put them in: the alternative text that names each link,
 * and where it leads.
 */
const SEEDED_BANNERS = [
  {
    link: `/series/${SEED_TENANT.series.publicId}`,
    name: `Read ${SEED_TENANT.series.title}`,
  },
  {
    link: `/labels/${SEED_TENANT.labelId}`,
    name: `Browse ${SEED_TENANT.labelName}`,
  },
  { link: "/series?free=1", name: "Browse series with free episodes" },
] as const;

test.describe("web-storefront campaign banners", () => {
  test("the top page opens on the banners showing now, in the operator's order", async ({
    page,
  }) => {
    await page.goto(storefrontPath("/"));

    const campaigns = page.getByRole("region", { name: "Campaigns" });
    await expect(campaigns.getByRole("link")).toHaveCount(
      SEEDED_BANNERS.length
    );
    await expect
      .poll(() =>
        campaigns
          .getByRole("link")
          .evaluateAll((links) =>
            links.map((link) => link.getAttribute("href"))
          )
      )
      .toEqual(SEEDED_BANNERS.map(({ link }) => storefrontPath(link)));

    // The image is all a banner's link holds, so its alternative text is what
    // tells one link from the next in a list of names.
    await Promise.all(
      SEEDED_BANNERS.map(({ link, name }) =>
        expect(
          campaigns.getByRole("link", { exact: true, name })
        ).toHaveAttribute("href", storefrontPath(link))
      )
    );

    // The band stands above the work the page opens with.
    const bandBottom = await campaigns.evaluate(
      (band) => band.getBoundingClientRect().bottom
    );

    const headingTop = await page
      .getByRole("heading", { level: 1 })
      .evaluate((heading) => heading.getBoundingClientRect().top);

    expect(bandBottom).toBeLessThan(headingTop);
  });

  test("the strip runs on past either end", async ({ page }) => {
    await page.goto(storefrontPath("/"));

    const campaigns = page.getByRole("region", { name: "Campaigns" });

    const previous = campaigns.getByRole("button", {
      name: "Previous campaign",
    });

    const next = campaigns.getByRole("button", { name: "Next campaign" });
    await expect(campaigns.getByText("1 / 3")).toBeVisible();

    // The buttons are a Client Component the server already drew, so a press
    // that lands before hydration is dropped; a visible button cannot tell.
    // It is pressed again only while the strip is still short of the last
    // banner, so a retry never moves on from a press that did land.
    const lastBanner = campaigns.getByText("3 / 3");

    await expect(async () => {
      if (!(await lastBanner.isVisible())) {
        await previous.click();
      }

      await expect(lastBanner).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 15_000 });

    await next.click();
    await expect(campaigns.getByText("1 / 3")).toBeVisible();
    await next.click();
    await next.click();
    await expect(lastBanner).toBeVisible();
    await next.click();
    await expect(campaigns.getByText("1 / 3")).toBeVisible();

    // Every slide, the copies at the two ends included, has a scroll position
    // that puts it in the centre. Without one the browser stops a copy short
    // of the centre, and the move onto the banner it copies shows as a jump.
    const reach = await campaigns.getByRole("list").evaluate((strip) => {
      const centring = [...strip.children].flatMap((slide) =>
        slide instanceof HTMLElement
          ? [slide.offsetLeft + slide.offsetWidth / 2 - strip.clientWidth / 2]
          : []
      );

      return {
        first: centring[0] ?? 0,
        last: centring.at(-1) ?? 0,
        max: strip.scrollWidth - strip.clientWidth,
      };
    });

    expect(reach.first).toBeGreaterThanOrEqual(-1);
    expect(reach.last).toBeLessThanOrEqual(reach.max + 1);

    // Wherever the strip went to get there, the banner in the centre is the
    // first one itself rather than the copy that stands after the last, so it
    // is the one a reader can follow.
    const centred = campaigns.getByRole("link").first();
    await expect(centred).toBeInViewport();
    await centred.click();
    await expect(page).toHaveURL(
      new RegExp(`${storefrontPath(SEEDED_BANNERS[0].link)}$`, "u")
    );
  });
});
