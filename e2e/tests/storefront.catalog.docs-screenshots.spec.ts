import { test } from "@playwright/test";

import {
  DOCS_LOCALES,
  docsTextPattern,
  expectDocsScreenshot,
} from "../src/docs-screenshots";
import { COMMENT_MODERATION_EPISODE } from "../src/scenarios/comment-moderation";
import {
  localeStorefrontPath,
  WEB_STOREFRONT_COMMENT_MODERATION_BASE_URL,
} from "../src/urls";

/**
 * The site's catalog pages, as the pages under
 * `docs/<locale>/4-console/1-catalog/` show them. They are photographed on the
 * moderation tenant, whose series `db/seeds/scenarios/450_docs_publishing.sql`
 * gives an episode scheduled for a fixed time.
 */
for (const locale of DOCS_LOCALES) {
  test(`web-storefront documentation screenshot of a series' next episode, in ${locale}`, async ({
    page,
  }) => {
    const path = `/series/${COMMENT_MODERATION_EPISODE.seriesPublicId}`;

    await page.goto(
      `${WEB_STOREFRONT_COMMENT_MODERATION_BASE_URL}${localeStorefrontPath(locale, path)}`
    );

    await expectDocsScreenshot(page, {
      locale,
      element: [
        page.getByRole("heading", { level: 1 }),
        page.getByRole("button", {
          name: docsTextPattern(locale, "storefront.share.aria"),
        }),
      ],
      page: "console/catalog/episodes",
      subject: "next-episode",
    });
  });
}
