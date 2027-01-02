// @vitest-environment jsdom

import { Code, ConnectError } from "@publira/api-client/errors";
import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { EpisodeEntitlementSourceState } from "#lib/catalog";

import { ReaderEpisodePrice } from "./reader-episode-price";

const { mockGetMySeriesPurchaseState, mockResolveAccessToken } = vi.hoisted(
  () => ({
    mockGetMySeriesPurchaseState: vi.fn(),
    mockResolveAccessToken: vi.fn(),
  })
);

vi.mock("#lib/series-purchases", () => ({
  getMySeriesPurchaseState: mockGetMySeriesPurchaseState,
}));

vi.mock("#lib/session", () => ({
  resolveAccessToken: mockResolveAccessToken,
}));

vi.mock("#lib/locale", () => ({
  getLocale: vi.fn(() => Promise.resolve("en")),
}));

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

const EPISODE_PUBLIC_ID = "EPISODE_001";

const holding = ({
  owned = false,
  source,
}: {
  owned?: boolean;
  source?: EpisodeEntitlementSourceState;
}) => ({
  holds: new Map([[EPISODE_PUBLIC_ID, { entitlementSource: source, owned }]]),
  ok: true,
  ownedEpisodeIds: new Set(),
  remainder: null,
  signedIn: true,
});

/** The row's price as the reader is shown it, as text. */
const renderPrice = async ({
  isFreePeriodOpen = false,
  price = "¥110",
}: {
  isFreePeriodOpen?: boolean;
  price?: string;
} = {}) => {
  const { container } = render(
    await ReaderEpisodePrice({
      isFreePeriodOpen,
      children: <span>{price}</span>,
      episodePublicId: EPISODE_PUBLIC_ID,
      seriesId: "SERIES_ID",
      tenantId: "TENANT_ID",
    })
  );

  return [...container.children].map((element) => element.textContent);
};

beforeEach(() => {
  mockResolveAccessToken.mockResolvedValue("session-token");
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("ReaderEpisodePrice", () => {
  it("says an owned episode is purchased in place of its price", async () => {
    mockGetMySeriesPurchaseState.mockResolvedValue(
      holding({ owned: true, source: "purchase" })
    );

    await expect(renderPrice()).resolves.toEqual(["Purchased"]);
  });

  it("keeps saying an episode is purchased beside an open free reading period, which hides the grant", async () => {
    mockGetMySeriesPurchaseState.mockResolvedValue(holding({ owned: true }));

    await expect(
      renderPrice({ isFreePeriodOpen: true, price: "Free until Thu" })
    ).resolves.toEqual(["Free until Thu", "Purchased"]);
  });

  it("says an episode the plan opens is included in it in place of its price", async () => {
    mockGetMySeriesPurchaseState.mockResolvedValue(
      holding({ source: "subscription" })
    );

    await expect(renderPrice()).resolves.toEqual(["Included in your plan"]);
  });

  it("says an Author's own episode is open to them in place of its price", async () => {
    mockGetMySeriesPurchaseState.mockResolvedValue(
      holding({ source: "creator" })
    );

    await expect(renderPrice()).resolves.toEqual(["Open to you as its author"]);
  });

  it("says an episode is open with a ticket beside its price", async () => {
    mockGetMySeriesPurchaseState.mockResolvedValue(
      holding({ source: "access_ticket" })
    );

    await expect(renderPrice()).resolves.toEqual([
      "¥110",
      "Open with a ticket",
    ]);
  });

  it("keeps the price of an episode the reader only rents, which they can still buy", async () => {
    mockGetMySeriesPurchaseState.mockResolvedValue(
      holding({ source: "purchase" })
    );

    await expect(renderPrice()).resolves.toEqual(["¥110"]);
  });

  it("keeps the price for a member of staff, and for a reader who holds nothing", async () => {
    mockGetMySeriesPurchaseState.mockResolvedValueOnce(
      holding({ source: "staff" })
    );
    await expect(renderPrice()).resolves.toEqual(["¥110"]);

    mockGetMySeriesPurchaseState.mockResolvedValueOnce(holding({}));
    await expect(renderPrice()).resolves.toEqual(["¥110"]);
  });

  it("keeps the price for a guest without asking what they hold", async () => {
    mockResolveAccessToken.mockResolvedValue("");

    await expect(renderPrice()).resolves.toEqual(["¥110"]);
    expect(mockGetMySeriesPurchaseState).not.toHaveBeenCalled();
  });

  it("keeps the price when what the reader holds could not be read", async () => {
    mockGetMySeriesPurchaseState.mockResolvedValue({
      message: "Could not read what you own.",
      ok: false,
    });

    await expect(renderPrice()).resolves.toEqual(["¥110"]);
  });

  it("throws on a failure the read could not classify, for the row's catch to keep the price", async () => {
    const failure = new ConnectError("handler panicked", Code.Internal);
    mockGetMySeriesPurchaseState.mockRejectedValue(failure);

    await expect(renderPrice()).rejects.toBe(failure);
  });
});
