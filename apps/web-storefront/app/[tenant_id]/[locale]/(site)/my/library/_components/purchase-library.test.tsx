// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen, within } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { resolveServerTree } from "#components/resolve-server-tree.testing";
import type { PurchaseItem } from "#lib/purchases";

import { PurchaseLibrary } from "./purchase-library";

const t = bindMessages(sharedCatalog("en"), "en");

// `<Message>` is an async Server Component, which the client renderer cannot
// mount. It resolves through the real catalog here, so the assertions stay on
// the copy a reader actually sees.
vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

vi.mock("#components/locale-context", () => ({
  useLocale: () => "en",
  useTenantDefaultLocale: () => "en",
}));

vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: ReactNode;
    href: string;
  } & ComponentProps<"a">) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

// The accessors read `next/root-params`, which only the Next.js compiler can
// provide. The catalog is the real one.
vi.mock("#lib/get-messages", () => ({
  getMessages: () => Promise.resolve(t),
}));

vi.mock("#lib/locale", () => ({
  getLocale: () => Promise.resolve("en"),
}));

vi.mock("#lib/messages", () => ({
  getMessagesFor: () => Promise.resolve(t),
}));

const purchase = (overrides: Partial<PurchaseItem> = {}): PurchaseItem => ({
  chargedByStore: false,
  currency: "JPY",
  expiresAt: "",
  id: "PURCHASE01",
  isActive: true,
  item: {
    kind: "episode",
    orderIndex: 3,
    publicId: "EPISODE001",
    title: "The Harbor",
  },
  kind: "purchase",
  listPrice: 1100,
  priceAtPurchase: 1100,
  promotionCode: "",
  purchasedAt: "2026-10-01T09:00:00Z",
  refundRequestedAmount: 0,
  refundedAmount: 0,
  refundedAt: "",
  revokedAt: "",
  series: { publicId: "SERIES001", title: "Night Ferry" },
  ...overrides,
});

/**
 * The library's cards and pagination are async Server Components, which the
 * client renderer cannot mount: the tree is resolved first, the way the page
 * shows it once its reads have settled.
 */
const renderLibrary = async (
  props: Partial<ComponentProps<typeof PurchaseLibrary>> = {}
) => {
  render(
    await resolveServerTree(
      PurchaseLibrary({
        issuer: {},
        locale: "en",
        nextToken: "",
        previousToken: "",
        purchases: [],
        timeZone: "UTC",
        token: "",
        ...props,
      })
    )
  );
};

afterEach(() => {
  cleanup();
});

describe("PurchaseLibrary", () => {
  it("tells a reader on the first page with no purchases that they have bought nothing", async () => {
    await renderLibrary();

    expect(screen.getByText("You have not bought any episodes")).toBeDefined();
    expect(
      screen.getByRole("link", { name: "Browse series" }).getAttribute("href")
    ).toBe("/series");
    expect(
      screen.queryByText("There are no purchases on this page.")
    ).toBeNull();
    expect(screen.queryByLabelText("Purchase history pagination")).toBeNull();
  });

  it("says a page past the last purchase is empty and links back to the first page", async () => {
    await renderLibrary({ token: "STALE" });

    expect(
      screen.getByText("There are no purchases on this page.")
    ).toBeDefined();
    expect(
      screen
        .getByRole("link", { name: "Show the first page" })
        .getAttribute("href")
    ).toBe("/my/library");
    expect(screen.queryByText("You have not bought any episodes")).toBeNull();
    expect(screen.queryByLabelText("Purchase history pagination")).toBeNull();
  });

  it("leaves the way back to the pagination when the empty page has a neighbour", async () => {
    await renderLibrary({ previousToken: "PREVIOUS", token: "STALE" });

    expect(
      screen.getByText("There are no purchases on this page.")
    ).toBeDefined();
    expect(
      screen.queryByRole("link", { name: "Show the first page" })
    ).toBeNull();
    expect(
      screen.getByRole("link", { name: "Previous page" }).getAttribute("href")
    ).toBe("/my/library?token=PREVIOUS");
  });

  it("says the bookshelf holds the readable purchases of this page", async () => {
    await renderLibrary({
      nextToken: "NEXT",
      purchases: [
        purchase(),
        purchase({
          id: "PURCHASE02",
          isActive: false,
          item: {
            kind: "episode",
            orderIndex: 1,
            publicId: "EPISODE002",
            title: "The Pier",
          },
        }),
      ],
    });

    const shelf = screen.getByText("Bookshelf").closest("section");
    const history = screen.getByText("Purchase history").closest("section");

    expect(shelf?.textContent).toContain(
      "Purchases on this page that you can read right now."
    );
    expect(shelf?.textContent).toContain("#3 The Harbor");
    expect(shelf?.textContent).not.toContain("#1 The Pier");
    expect(history?.textContent).toContain("#1 The Pier");
    expect(
      screen.getByRole("link", { name: "Next page" }).getAttribute("href")
    ).toBe("/my/library?token=NEXT");
  });

  it("marks a full refund staff asked for as requested until the provider confirms it, and says reading again takes a new way in", async () => {
    await renderLibrary({
      purchases: [
        purchase({
          isActive: false,
          refundRequestedAmount: 1100,
          revokedAt: "2026-10-02T09:00:00Z",
        }),
      ],
    });

    const card = screen.getByText("#3 The Harbor").closest("article");

    expect(card?.textContent).toContain("Refund requested");
    expect(card?.textContent).toContain(
      "A refund of ¥1,100 has been requested. It is complete once the payment provider confirms it."
    );
    expect(card?.textContent).not.toContain("Refunded");
    expect(card?.textContent).not.toContain("Canceled");
    expect(card?.textContent).not.toContain("No expiry");
    expect(card?.textContent).toContain("Access ended");

    const text = card?.textContent ?? "";

    expect(
      text.indexOf(
        "This purchase no longer opens anything to read. To read again, buy it again, or use a ticket or a subscription that opens it."
      )
    ).toBeGreaterThan(-1);
    expect(
      text.indexOf("This purchase no longer opens anything to read.")
    ).toBeLessThan(text.lastIndexOf("Open episode"));
  });

  it("marks a refund the provider confirmed as refunded, with what it refunded", async () => {
    await renderLibrary({
      purchases: [
        purchase({
          isActive: false,
          refundedAmount: 1100,
          refundedAt: "2026-10-03T09:00:00Z",
          revokedAt: "2026-10-02T09:00:00Z",
        }),
      ],
    });

    const card = screen.getByText("#3 The Harbor").closest("article");

    expect(card?.textContent).toContain("Refunded");
    expect(card?.textContent).toContain(
      "The payment provider has refunded ¥1,100."
    );
    expect(card?.textContent).not.toContain("Refund requested");
  });

  it("marks a purchase revoked with no refund waiting as canceled", async () => {
    await renderLibrary({
      purchases: [
        purchase({ isActive: false, revokedAt: "2026-10-02T09:00:00Z" }),
      ],
    });

    const card = screen.getByText("#3 The Harbor").closest("article");

    expect(card?.textContent).toContain("Canceled");
    expect(card?.textContent).not.toContain("Refund requested");
    expect(card?.textContent).toContain(
      "This purchase no longer opens anything to read."
    );
  });

  it("keeps a purchase refunded in part readable, and says what of the refund waits", async () => {
    await renderLibrary({
      purchases: [purchase({ refundRequestedAmount: 300 })],
    });

    const card = screen.getByText("#3 The Harbor").closest("article");

    expect(card?.textContent).toContain("Readable");
    expect(card?.textContent).toContain("No expiry");
    expect(card?.textContent).toContain("A refund of ¥300 has been requested.");
    expect(card?.textContent).not.toContain(
      "This purchase no longer opens anything to read."
    );
  });

  it.each([
    { isActive: true, section: "Bookshelf" },
    { isActive: false, section: "Purchase history" },
  ])(
    "lists the episodes a purchase of the rest of a series covered under $section, each linked to its page",
    async ({ isActive, section }) => {
      await renderLibrary({
        purchases: [
          purchase({
            isActive,
            item: {
              episodeCount: 2,
              episodes: [
                {
                  locale: "en",
                  orderIndex: 4,
                  publicId: "EPISODE004",
                  title: "Lantern",
                },
                {
                  locale: "ja",
                  orderIndex: 5,
                  publicId: "EPISODE005",
                  title: "Tide",
                },
              ],
              kind: "series_bundle",
            },
          }),
        ],
      });

      expect(screen.getByRole("heading", { name: section })).toBeDefined();
      expect(
        screen
          .getByRole("link", { name: "Remaining episodes (2)" })
          .getAttribute("href")
      ).toBe("/series/SERIES001");

      const links = within(screen.getByRole("list")).getAllByRole("link");

      expect(
        links.map((link) => ({
          href: link.getAttribute("href"),
          lang: link.lang,
          name: link.textContent,
        }))
      ).toEqual([
        {
          href: "/series/SERIES001/episodes/EPISODE004",
          lang: "en",
          name: "#4 Lantern",
        },
        {
          href: "/series/SERIES001/episodes/EPISODE005",
          lang: "ja",
          name: "#5 Tide",
        },
      ]);
    }
  );

  it("keeps the count alone when the API names no episode of the rest of a series", async () => {
    await renderLibrary({
      purchases: [
        purchase({
          item: { episodeCount: 2, episodes: [], kind: "series_bundle" },
        }),
      ],
    });

    expect(
      screen.getByRole("link", { name: "Remaining episodes (2)" })
    ).toBeDefined();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("lists no episodes under the purchase of one episode or of a volume", async () => {
    await renderLibrary({
      purchases: [
        purchase(),
        purchase({
          id: "PURCHASE02",
          item: { kind: "volume", publicId: "VOLUME01", title: "Volume 1" },
        }),
      ],
    });

    expect(screen.getByRole("link", { name: "#3 The Harbor" })).toBeDefined();
    expect(screen.getByRole("link", { name: "Volume 1" })).toBeDefined();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("says a download that could not be read whole failed", async () => {
    await renderLibrary({ downloadFailed: true, purchases: [purchase()] });

    expect(screen.getByRole("status").textContent).toContain(
      "Could not download your purchases."
    );
  });

  it("says nothing about the download when the reader did not come back from one", async () => {
    await renderLibrary({ purchases: [purchase()] });

    expect(screen.queryByText("Could not download your purchases.")).toBeNull();
  });
});
