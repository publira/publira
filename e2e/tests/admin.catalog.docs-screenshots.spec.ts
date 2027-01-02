import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { strToU8, zipSync } from "fflate";

import type { ConsoleSessions } from "../src/console-sessions";
import { test } from "../src/console-sessions";
import {
  DOCS_LOCALES,
  docsField,
  docsScreen,
  docsScreenHeader,
  docsSection,
  docsText,
  expectDocsScreenshot,
  setDocsLocale,
} from "../src/docs-screenshots";
import { fillField } from "../src/forms";
import { SEED_CATALOG } from "../src/scenarios/admin-publish";
import {
  COMMENT_MODERATION_ADMIN,
  COMMENT_MODERATION_EPISODE,
} from "../src/scenarios/comment-moderation";
import { DOCS_WEBHOOKS_ADMIN } from "../src/scenarios/docs-webhooks";
import { EYE_CATCH_SOURCE_FIXTURE } from "../src/scenarios/eye-catch";
import { SEED_TENANT } from "../src/scenarios/multi-tenant";
import { SEED_ADMIN } from "../src/scenarios/seed-users";
import {
  WEB_ADMIN_BASE_URL,
  WEB_ADMIN_COMMENT_MODERATION_BASE_URL,
  WEB_ADMIN_DOCS_WEBHOOKS_BASE_URL,
} from "../src/urls";

/**
 * The tenant console's catalog screens, as the pages under
 * `docs/<locale>/4-console/1-catalog/` show them: the series, episodes,
 * labels, Authors, Author roles, and genres the seed tenant holds.
 *
 * Nothing here saves anything on the seed tenant. A dialog is opened and left
 * unsubmitted, and a checkbox ticked to open one is never saved, so the
 * catalog stays the one the other screenshot projects photograph. The seed
 * publishes every episode it writes, so the episode list is photographed on
 * the moderation tenant, whose series `db/seeds/scenarios/450_docs_publishing.sql`
 * gives a scheduled episode and a draft; the draft is also where an episode's
 * cover is uploaded to be photographed. The episodes waiting for review are
 * listed only on a tenant that requires it, which is the one
 * `db/seeds/scenarios/995_docs_episode_review.sql` turns it on for.
 */
test.use({ baseURL: WEB_ADMIN_BASE_URL });

const SERIES = SEED_TENANT.series.publicId;
const EPISODE = "SeedEPSDAAA1";

/**
 * The one seeded episode with a price, `Seed Episode 001-10`, which a campaign
 * price needs to be offered at all.
 */
const PAID_EPISODE = "SeedEPSDAA1A";

/** The seed's first genre, named in the default language alone. */
const GENRE = "SeedGENRAAA1";

/** The draft `450_docs_publishing.sql` adds to the moderation tenant's series. */
const DOCS_DRAFT_EPISODE = "DocsEPSDAAA2";

/** Sign in as the seed tenant's admin and open `path` in `locale`. */
const openScreen = async (
  page: Page,
  consoleSessions: ConsoleSessions,
  locale: string,
  path: string
): Promise<void> => {
  await consoleSessions.signIn(page, SEED_ADMIN, WEB_ADMIN_BASE_URL);
  await setDocsLocale(page, WEB_ADMIN_BASE_URL, locale);
  await page.goto(path);
};

/**
 * Sign in to the moderation tenant, whose series `450_docs_publishing.sql`
 * gives a scheduled episode, a draft, and two volumes, and open `path` there
 * in `locale`.
 */
const openModerationScreen = async (
  page: Page,
  consoleSessions: ConsoleSessions,
  locale: string,
  path: string
): Promise<void> => {
  await consoleSessions.signIn(
    page,
    COMMENT_MODERATION_ADMIN,
    WEB_ADMIN_COMMENT_MODERATION_BASE_URL
  );
  await setDocsLocale(page, WEB_ADMIN_COMMENT_MODERATION_BASE_URL, locale);
  await page.goto(`${WEB_ADMIN_COMMENT_MODERATION_BASE_URL}${path}`);
};

for (const locale of DOCS_LOCALES) {
  const t = (key: string): string => docsText(locale, key);

  test.describe(`web-admin catalog documentation screenshots in ${locale}`, () => {
    test("the sidebar's Catalog group, for Publishing works", async ({
      consoleSessions,
      page,
    }) => {
      await openScreen(page, consoleSessions, locale, "/series");

      const sidebar = page.getByRole("navigation").first();
      await expectDocsScreenshot(page, {
        locale,
        element: [
          sidebar.getByText(t("admin.nav.catalog"), { exact: true }),
          sidebar.getByRole("link", { name: t("admin.nav.genres_label") }),
        ],
        page: "console/catalog",
        subject: "catalog-group",
      });
    });

    test.describe("series", () => {
      test("the series list, with its filters and row actions", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(page, consoleSessions, locale, "/series");

        await expectDocsScreenshot(page, {
          locale,
          element: [docsScreenHeader(page), page.getByRole("row").nth(3)],
          page: "console/catalog/series",
          subject: "list",
        });
      });

      test("the import from a ZIP, checked and ready to send", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(page, consoleSessions, locale, "/series");
        await page
          .getByRole("button", { name: t("admin.series.import.action") })
          .click();

        const dialog = page.getByRole("dialog");

        await dialog
          .getByLabel(t("admin.series.import.file_label"))
          .setInputFiles({
            buffer: Buffer.from(
              zipSync({
                "ep01/001.png": strToU8("page"),
                "ep02/001.png": strToU8("page"),
                "publira-import.json": strToU8(
                  JSON.stringify({
                    episodes: [
                      { pages: ["ep01/001.png"], title: "Episode 1" },
                      { pages: ["ep02/001.png"], title: "Episode 2" },
                    ],
                    series: { title: "Northern Lights" },
                    version: 1,
                  })
                ),
              })
            ),
            mimeType: "application/zip",
            name: "import.zip",
          });

        await expect(
          dialog.getByRole("button", {
            exact: true,
            name: t("admin.series.import.submit"),
          })
        ).toBeEnabled();

        await expectDocsScreenshot(page, {
          locale,
          element: dialog,
          page: "console/catalog/episodes",
          subject: "import",
        });
      });

      test.describe("the series form", () => {
        test.beforeEach(async ({ consoleSessions, page }) => {
          await openScreen(page, consoleSessions, locale, "/series/new");
          await expect(
            page.getByRole("heading", {
              level: 1,
              name: t("admin.series.new_title"),
            })
          ).toBeVisible();
        });

        test("what readers see first", async ({ page }) => {
          await expectDocsScreenshot(page, {
            locale,
            element: [
              docsScreenHeader(page),
              docsField(
                page.getByRole("combobox", {
                  name: t("admin.series.form.label"),
                })
              ),
            ],
            page: "console/catalog/series",
            subject: "create-form",
          });
        });

        test("genres and tags", async ({ page }) => {
          await expectDocsScreenshot(page, {
            locale,
            element: [
              docsField(
                page.getByRole("combobox", {
                  exact: true,
                  name: t("admin.series.form.genres"),
                })
              ),
              docsField(
                page.getByRole("combobox", {
                  name: t("admin.series.form.tags"),
                })
              ),
            ],
            page: "console/catalog/series",
            subject: "genres-and-tags",
          });
        });

        test("the cover image field", async ({ page }) => {
          await expectDocsScreenshot(page, {
            locale,
            element: docsField(
              page.getByRole("button", {
                exact: true,
                name: t("admin.series.form.eye_catch"),
              })
            ),
            page: "console/catalog/series",
            subject: "cover-image-field",
          });
        });

        test("the publication date and time", async ({ page }) => {
          await expectDocsScreenshot(page, {
            locale,
            element: docsField(
              page.getByRole("textbox", {
                name: t("admin.series.form.published_at"),
              })
            ),
            page: "console/catalog/series",
            subject: "publication-date",
          });
        });

        test("Shown on and Sold on", async ({ page }) => {
          await expectDocsScreenshot(page, {
            locale,
            element: [
              docsField(
                page.getByRole("combobox", {
                  name: t("admin.series.form.availability"),
                })
              ),
              docsField(
                page.getByRole("combobox", {
                  name: t("admin.series.form.purchase_availability"),
                })
              ),
            ],
            page: "console/catalog/series",
            subject: "shown-on-and-sold-on",
          });
        });

        test("the serialization status and update schedule", async ({
          page,
        }) => {
          await expectDocsScreenshot(page, {
            locale,
            element: [
              docsField(
                page.getByRole("combobox", {
                  name: t("admin.series.form.status"),
                })
              ),
              docsField(
                page.getByRole("group", {
                  name: t("admin.series.form.schedule"),
                })
              ),
            ],
            page: "console/catalog/series",
            subject: "serialization",
          });
        });

        test("the age rating", async ({ page }) => {
          await expectDocsScreenshot(page, {
            locale,
            element: docsField(
              page.getByRole("combobox", {
                name: t("admin.series.form.age_rating"),
              })
            ),
            page: "console/catalog/series",
            subject: "age-rating",
          });
        });

        test("how comments are published", async ({ page }) => {
          await expectDocsScreenshot(page, {
            locale,
            element: docsField(
              page.getByRole("combobox", {
                name: t("admin.series.form.comment_mode"),
              })
            ),
            page: "console/catalog/series",
            subject: "comments",
          });
        });

        test("the reading direction and spreads", async ({ page }) => {
          await expectDocsScreenshot(page, {
            locale,
            element: [
              docsField(
                page.getByRole("combobox", {
                  name: t("admin.series.form.reading_direction"),
                })
              ),
              docsField(
                page.getByRole("spinbutton", {
                  name: t("admin.series.form.spread_start"),
                })
              ),
            ],
            page: "console/catalog/series",
            subject: "reading-direction",
          });
        });

        test("the reading period", async ({ page }) => {
          await expectDocsScreenshot(page, {
            locale,
            element: docsField(
              page.getByRole("spinbutton", {
                name: t("admin.series.form.reading_period"),
              })
            ),
            page: "console/catalog/series",
            subject: "reading-period",
          });
        });
      });

      test("the language tabs above the series form", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(page, consoleSessions, locale, `/series/${SERIES}`);

        await expectDocsScreenshot(page, {
          locale,
          element: [
            page.getByRole("navigation", {
              name: t("admin.translations.tabs_label"),
            }),
            docsField(
              page.getByRole("textbox", { name: t("admin.series.form.title") })
            ),
          ],
          page: "console/catalog/series",
          subject: "languages",
        });
      });

      test("the cover image tab, with its four shapes", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(
          page,
          consoleSessions,
          locale,
          `/series/${SERIES}?tab=eye-catch`
        );

        await expectDocsScreenshot(page, {
          locale,
          element: [
            docsScreenHeader(page),
            docsSection(page, t("admin.eye_catch.aspect.title")),
          ],
          page: "console/catalog/series",
          subject: "cover-image",
        });
      });

      test("Free if you wait, below the series form", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(page, consoleSessions, locale, `/series/${SERIES}`);

        await expectDocsScreenshot(page, {
          locale,
          element: docsSection(page, t("admin.series.wait_free.title")),
          page: "console/catalog/series",
          subject: "free-if-you-wait",
        });
      });

      test("Free after publication, below Free if you wait", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(page, consoleSessions, locale, `/series/${SERIES}`);

        await expectDocsScreenshot(page, {
          locale,
          element: docsSection(page, t("admin.series.free_after.title")),
          page: "console/catalog/series",
          subject: "free-after-publication",
        });
      });

      // The dialog is left with the title typed and never submitted, so the
      // seed series stays.
      test("the dialog that deletes a series, with its title typed", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(page, consoleSessions, locale, `/series/${SERIES}`);
        await page
          .getByRole("button", { name: t("admin.series.delete.action") })
          .click();

        const dialog = page.getByRole("dialog");

        const heading =
          (await dialog.getByRole("heading").first().textContent()) ?? "";

        // The heading quotes the title in the locale's own marks.
        const title = heading.slice(
          heading.search(/[“「]/u) + 1,
          Math.max(heading.lastIndexOf("”"), heading.lastIndexOf("」"))
        );

        expect(title).not.toBe("");
        await fillField(dialog.getByRole("textbox"), title);
        await expect(
          dialog.getByRole("button", {
            name: t("admin.series.delete.confirm_action"),
          })
        ).toBeEnabled();

        await expectDocsScreenshot(page, {
          locale,
          element: dialog,
          page: "console/catalog/series",
          subject: "delete",
        });
      });

      test.describe("volumes", () => {
        const volumesPath = `/series/${COMMENT_MODERATION_EPISODE.seriesPublicId}/volumes`;

        test("the Volumes tab, with a volume on sale and one that is not", async ({
          consoleSessions,
          page,
        }) => {
          await openModerationScreen(
            page,
            consoleSessions,
            locale,
            volumesPath
          );

          await expectDocsScreenshot(page, {
            locale,
            element: [
              docsScreenHeader(page),
              // The volume `450_docs_publishing.sql` leaves off sale, which
              // the list shows last.
              page
                .getByRole("listitem")
                .filter({ hasText: "Moderation Volume 2" }),
            ],
            page: "console/catalog/series",
            subject: "volumes",
          });
        });

        test("the episodes of a volume that has been on sale", async ({
          consoleSessions,
          page,
        }) => {
          await openModerationScreen(
            page,
            consoleSessions,
            locale,
            `${volumesPath}/DocsVLMEAAA1`
          );

          await expectDocsScreenshot(page, {
            locale,
            element: docsSection(
              page,
              t("admin.series.volumes.episodes.title")
            ),
            page: "console/catalog/series",
            subject: "volume-episodes",
          });
        });

        test("the bookstore links of a volume", async ({
          consoleSessions,
          page,
        }) => {
          await openModerationScreen(
            page,
            consoleSessions,
            locale,
            `${volumesPath}/DocsVLMEAAA1`
          );

          await expectDocsScreenshot(page, {
            locale,
            element: docsSection(
              page,
              t("admin.series.volumes.bookstore_links.title")
            ),
            page: "console/catalog/series",
            subject: "volume-bookstore-links",
          });
        });

        test("the sale of a volume", async ({ consoleSessions, page }) => {
          await openModerationScreen(
            page,
            consoleSessions,
            locale,
            `${volumesPath}/DocsVLMEAAA1`
          );

          await expectDocsScreenshot(page, {
            locale,
            element: docsSection(page, t("admin.series.volumes.sale.title")),
            page: "console/catalog/series",
            subject: "volume-sale",
          });
        });
      });
    });

    test.describe("episodes", () => {
      const episodesPath = `/series/${SERIES}/episodes`;
      const editPath = `${episodesPath}/${EPISODE}`;

      test("the episode list, with an episode in each state", async ({
        consoleSessions,
        page,
      }) => {
        const path = `/series/${COMMENT_MODERATION_EPISODE.seriesPublicId}/episodes`;
        await openModerationScreen(page, consoleSessions, locale, path);

        await expectDocsScreenshot(page, {
          locale,
          element: [
            docsScreenHeader(page),
            page
              .getByRole("link", {
                exact: true,
                name: t("admin.series.episodes.edit_action"),
              })
              .nth(2),
          ],
          page: "console/catalog/episodes",
          subject: "list",
        });
      });

      test("the episodes waiting for review, one of them returned before", async ({
        consoleSessions,
        page,
      }) => {
        await consoleSessions.signIn(
          page,
          DOCS_WEBHOOKS_ADMIN,
          WEB_ADMIN_DOCS_WEBHOOKS_BASE_URL
        );
        await setDocsLocale(page, WEB_ADMIN_DOCS_WEBHOOKS_BASE_URL, locale);
        await page.goto(
          `${WEB_ADMIN_DOCS_WEBHOOKS_BASE_URL}/episodes-in-review`
        );

        await expectDocsScreenshot(page, {
          locale,
          element: [
            docsScreenHeader(page),
            page.getByRole("main").getByRole("table"),
          ],
          page: "console/catalog/episodes",
          subject: "in-review",
        });
      });

      test("the publishing calendar, with a month's scheduled episode", async ({
        consoleSessions,
        page,
      }) => {
        // The month the moderation tenant's scheduled episode is due in, in
        // 2099, so no day of it is marked as today on any run.
        await openModerationScreen(
          page,
          consoleSessions,
          locale,
          "/calendar?month=2099-01"
        );

        await expectDocsScreenshot(page, {
          locale,
          element: [
            docsScreenHeader(page),
            page.getByRole("main").getByRole("list").first(),
          ],
          page: "console/catalog/episodes",
          subject: "calendar",
        });
      });

      test("the form that creates an episode", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(page, consoleSessions, locale, `${episodesPath}/new`);

        await expectDocsScreenshot(page, {
          locale,
          element: [
            docsScreenHeader(page),
            page.getByRole("button", {
              name: t("admin.series.episodes.form.create"),
            }),
          ],
          page: "console/catalog/episodes",
          subject: "create-form",
        });
      });

      for (const [subject, title] of [
        ["title", "admin.series.episodes.rename.title"],
        ["add-pages", "admin.series.episodes.pages.title"],
        ["registered-pages", "admin.series.episodes.image_list_title"],
        ["page-layout", "admin.series.episodes.layout.title"],
        ["credits", "admin.series.episodes.credits.title"],
        ["free-reading-periods", "admin.series.episodes.free_windows.title"],
        ["publishing-settings", "admin.series.episodes.schedule_title"],
      ] as const) {
        test(`the ${subject} section of the episode's edit screen`, async ({
          consoleSessions,
          page,
        }) => {
          await openScreen(page, consoleSessions, locale, editPath);

          await expectDocsScreenshot(page, {
            element: docsSection(page, t(title)),
            page: "console/catalog/episodes",
            locale,
            subject,
          });
        });
      }

      // A free episode has no preview pages to set, so the section is taken on
      // the paid one, where every field of it shows.
      test("the price and reading period section of a paid episode's edit screen", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(
          page,
          consoleSessions,
          locale,
          `${episodesPath}/${PAID_EPISODE}`
        );

        await expectDocsScreenshot(page, {
          locale,
          element: docsSection(page, t("admin.series.episodes.pricing.title")),
          page: "console/catalog/episodes",
          subject: "price-and-reading-period",
        });
      });

      test("the campaign prices section of a paid episode's edit screen", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(
          page,
          consoleSessions,
          locale,
          `${episodesPath}/${PAID_EPISODE}`
        );

        await expectDocsScreenshot(page, {
          locale,
          element: docsSection(
            page,
            t("admin.series.episodes.campaign_prices.title")
          ),
          page: "console/catalog/episodes",
          subject: "campaign-prices",
        });
      });

      test("the preview on the episode's edit screen", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(page, consoleSessions, locale, editPath);

        const preview = docsSection(
          page,
          t("admin.series.episodes.preview.title")
        );

        // A page reports that it is drawn, so the shot waits for pixels
        // rather than for the element that will hold them — every page the
        // rail holds, the spreads either side included.
        await expect(
          preview.locator("[data-page-status]").first()
        ).toBeVisible();
        await expect(
          preview.locator('[data-page-status]:not([data-page-status="loaded"])')
        ).toHaveCount(0);

        await expectDocsScreenshot(page, {
          locale,
          element: preview,
          page: "console/catalog/episodes",
          subject: "preview",
        });
      });

      test("Shown on and Sold on, on the episode's edit screen", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(page, consoleSessions, locale, editPath);

        await expectDocsScreenshot(page, {
          locale,
          element: [
            docsSection(page, t("admin.series.episodes.availability.title")),
            docsSection(
              page,
              t("admin.series.episodes.purchase_availability.title")
            ),
          ],
          page: "console/catalog/episodes",
          subject: "shown-on-and-sold-on",
        });
      });

      // The dialog is left with the title typed and never submitted, so the
      // seed episode stays.
      test("the dialog that deletes an episode, with its title typed", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(page, consoleSessions, locale, editPath);
        await page
          .getByRole("button", {
            name: t("admin.series.episodes.delete.action"),
          })
          .click();

        const dialog = page.getByRole("dialog");

        const heading =
          (await dialog.getByRole("heading").first().textContent()) ?? "";

        // The heading quotes the title in the locale's own marks.
        const title = heading.slice(
          heading.search(/[“「]/u) + 1,
          Math.max(heading.lastIndexOf("”"), heading.lastIndexOf("」"))
        );

        expect(title).not.toBe("");
        await fillField(dialog.getByRole("textbox"), title);
        await expect(
          dialog.getByRole("button", {
            name: t("admin.series.episodes.delete.confirm_action"),
          })
        ).toBeEnabled();

        await expectDocsScreenshot(page, {
          locale,
          element: dialog,
          page: "console/catalog/episodes",
          subject: "delete",
        });
      });

      test.describe("the episode list's dialogs", () => {
        test.beforeEach(async ({ consoleSessions, page }) => {
          await openScreen(page, consoleSessions, locale, episodesPath);
          // Three episodes, as an editor about to change their credits, or
          // put them on sale, together would pick them. Nothing is saved.
          // The first is Select all on this page.
          const boxes = page.getByRole("main").getByRole("checkbox");
          await boxes.nth(1).check();
          await boxes.nth(2).check();
          await boxes.nth(3).check();
        });

        test("the credits of many episodes at once", async ({ page }) => {
          // Tall enough for the whole dialog, which scrolls inside itself at
          // the project's height and would be photographed cut off.
          await page.setViewportSize({ height: 1600, width: 1280 });
          await page
            .getByRole("button", {
              exact: true,
              name: t("admin.series.episodes.credits_action"),
            })
            .click();
          // The dialog opens on a line saying the episodes are loading, and
          // lays out its form once they arrive.
          await expect(
            page.getByRole("dialog").getByRole("button", {
              name: t("admin.series.episodes.credits.apply"),
            })
          ).toBeVisible();

          await expectDocsScreenshot(page, {
            locale,
            element: page.getByRole("dialog"),
            page: "console/catalog/episodes",
            subject: "bulk-credits",
          });
        });

        test("a free reading period on many episodes at once", async ({
          page,
        }) => {
          await page
            .getByRole("button", {
              exact: true,
              name: t("admin.series.episodes.free_windows.bulk_action"),
            })
            .click();

          await expectDocsScreenshot(page, {
            locale,
            element: page.getByRole("dialog"),
            page: "console/catalog/episodes",
            subject: "bulk-free-reading-period",
          });
        });

        test("a campaign price on many episodes at once", async ({ page }) => {
          await page
            .getByRole("button", {
              exact: true,
              name: t("admin.series.episodes.campaign_prices.bulk_action"),
            })
            .click();

          await expectDocsScreenshot(page, {
            locale,
            element: page.getByRole("dialog"),
            page: "console/catalog/episodes",
            subject: "bulk-campaign-price",
          });
        });
      });
    });

    test.describe("labels", () => {
      test("the label list", async ({ consoleSessions, page }) => {
        await openScreen(page, consoleSessions, locale, "/labels");

        await expectDocsScreenshot(page, {
          locale,
          element: [docsScreenHeader(page), page.getByRole("row").nth(3)],
          page: "console/catalog/labels",
          subject: "list",
        });
      });

      test("the form that creates a label", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(page, consoleSessions, locale, "/labels/new");

        await expectDocsScreenshot(page, {
          locale,
          element: [
            docsScreenHeader(page),
            page.getByRole("button", { name: t("admin.labels.form.create") }),
          ],
          page: "console/catalog/labels",
          subject: "create-form",
        });
      });

      test("a label's page, with its two tabs", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(
          page,
          consoleSessions,
          locale,
          `/labels/${SEED_CATALOG.labelPublicId}`
        );

        await expectDocsScreenshot(page, {
          locale,
          element: [
            docsScreenHeader(page),
            page.getByRole("button", { name: t("admin.labels.form.update") }),
          ],
          page: "console/catalog/labels",
          subject: "edit",
        });
      });

      // The dialog is left with the name typed and never submitted, so the
      // seed label stays.
      test("the dialog that deletes a label, with its name typed", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(
          page,
          consoleSessions,
          locale,
          `/labels/${SEED_CATALOG.labelPublicId}`
        );
        await page
          .getByRole("button", { name: t("admin.labels.delete.action") })
          .click();

        const dialog = page.getByRole("dialog");

        const heading =
          (await dialog.getByRole("heading").first().textContent()) ?? "";

        // The heading quotes the name in the locale's own marks.
        const name = heading.slice(
          heading.search(/[“「]/u) + 1,
          Math.max(heading.lastIndexOf("”"), heading.lastIndexOf("」"))
        );

        expect(name).not.toBe("");
        await fillField(dialog.getByRole("textbox"), name);
        await expect(
          dialog.getByRole("button", {
            name: t("admin.labels.delete.confirm_action"),
          })
        ).toBeEnabled();

        await expectDocsScreenshot(page, {
          locale,
          element: dialog,
          page: "console/catalog/labels",
          subject: "delete",
        });
      });
    });

    test.describe("Authors and Author roles", () => {
      test("the Author list", async ({ consoleSessions, page }) => {
        await openScreen(page, consoleSessions, locale, "/creators");

        await expectDocsScreenshot(page, {
          locale,
          element: [docsScreenHeader(page), page.getByRole("row").nth(3)],
          page: "console/catalog/authors",
          subject: "list",
        });
      });

      test("the form that creates an Author", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(page, consoleSessions, locale, "/creators/new");

        await expectDocsScreenshot(page, {
          locale,
          element: [
            docsScreenHeader(page),
            page.getByRole("button", { name: t("admin.creators.form.create") }),
          ],
          page: "console/catalog/authors",
          subject: "create-form",
        });
      });

      test("the reader accounts linked to an Author", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(
          page,
          consoleSessions,
          locale,
          `/creators/${SEED_CATALOG.creatorPublicId}`
        );

        await expectDocsScreenshot(page, {
          locale,
          element: docsSection(page, t("admin.creators.accounts.title")),
          page: "console/catalog/authors",
          subject: "reader-accounts",
        });
      });

      // The seed Author is credited on the seed series and every one of its
      // episodes, so the shot ends at the third credit: the series' own and
      // the first of its episodes'.
      test("the credits naming an Author", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(
          page,
          consoleSessions,
          locale,
          `/creators/${SEED_CATALOG.creatorPublicId}`
        );

        const section = docsSection(page, t("admin.creators.credits.title"));

        await expectDocsScreenshot(page, {
          locale,
          element: [
            section.getByRole("heading", { level: 2 }),
            section.getByRole("row").nth(3),
          ],
          page: "console/catalog/authors",
          subject: "credits-list",
        });
      });

      // The dialog is left with the name typed and never submitted, so the
      // seed Author stays.
      test("the dialog that deletes an Author, with their name typed", async ({
        consoleSessions,
        page,
      }) => {
        await openScreen(
          page,
          consoleSessions,
          locale,
          `/creators/${SEED_CATALOG.creatorPublicId}`
        );
        await page
          .getByRole("button", { name: t("admin.creators.delete.action") })
          .click();

        const dialog = page.getByRole("dialog");

        await fillField(dialog.getByRole("textbox"), SEED_CATALOG.creatorName);
        await expect(
          dialog.getByRole("button", {
            name: t("admin.creators.delete.confirm_action"),
          })
        ).toBeEnabled();

        await expectDocsScreenshot(page, {
          locale,
          element: dialog,
          page: "console/catalog/authors",
          subject: "delete",
        });
      });

      test("the Author roles", async ({ consoleSessions, page }) => {
        await openScreen(page, consoleSessions, locale, "/creator-roles");

        await expectDocsScreenshot(page, {
          locale,
          element: docsScreen(page),
          page: "console/catalog/authors",
          subject: "roles",
        });
      });

      test("the credits on a series", async ({ consoleSessions, page }) => {
        await openScreen(page, consoleSessions, locale, `/series/${SERIES}`);

        await expectDocsScreenshot(page, {
          locale,
          element: docsField(
            page.getByRole("group", { name: t("admin.series.form.creators") })
          ),
          page: "console/catalog/authors",
          subject: "credits",
        });
      });
    });

    test("the genre list", async ({ consoleSessions, page }) => {
      await openScreen(page, consoleSessions, locale, "/genres");

      await expectDocsScreenshot(page, {
        locale,
        element: docsScreen(page),
        page: "console/catalog/genres",
        subject: "list",
      });
    });

    test("a genre's name in each language", async ({
      consoleSessions,
      page,
    }) => {
      await openScreen(page, consoleSessions, locale, `/genres/${GENRE}`);
      await expect(
        page.getByRole("group", { name: t("admin.genres.form.name") })
      ).toBeVisible();

      await expectDocsScreenshot(page, {
        locale,
        element: docsScreen(page),
        page: "console/catalog/genres",
        subject: "names",
      });
    });
  });
}

/**
 * No seeded episode has a cover of its own, and a tab without one shows none
 * of the four shapes, so the shot uploads one first. It does so on the
 * moderation tenant's draft, which no other shot shows and which
 * `450_docs_publishing.sql` writes afresh, cover gone, on the next run. Every
 * locale uploads to the same draft, so every locale's copy of the test runs in
 * order on one worker rather than beside the others.
 */
test.describe("web-admin episode cover documentation screenshots", () => {
  test.describe.configure({ mode: "default" });

  for (const locale of DOCS_LOCALES) {
    const t = (key: string): string => docsText(locale, key);

    test(`the cover image tab, with the episode's own cover, in ${locale}`, async ({
      consoleSessions,
      page,
    }) => {
      const path = `/series/${COMMENT_MODERATION_EPISODE.seriesPublicId}/episodes/${DOCS_DRAFT_EPISODE}?tab=eye-catch`;
      await openModerationScreen(page, consoleSessions, locale, path);

      await page
        .locator('input[name="eye_catch_image"]')
        .setInputFiles(EYE_CATCH_SOURCE_FIXTURE);
      await page
        .getByRole("button", {
          name: t("admin.series.episodes.eye_catch.update"),
        })
        .click();
      await expect(
        page.getByRole("status").filter({
          hasText: t("admin.series.episodes.eye_catch.updated"),
        })
      ).toBeVisible({
        // Uploading a whole eye-catch crops and encodes twelve images.
        timeout: 60_000,
      });
      // The reload drops the notice and the picked file's preview, so the
      // tab shows what was stored, as it does when it is opened.
      await page.reload();

      await expectDocsScreenshot(page, {
        locale,
        element: [
          docsScreenHeader(page),
          docsSection(page, t("admin.eye_catch.aspect.title")),
        ],
        page: "console/catalog/episodes",
        subject: "cover-image",
      });
    });
  }
});
