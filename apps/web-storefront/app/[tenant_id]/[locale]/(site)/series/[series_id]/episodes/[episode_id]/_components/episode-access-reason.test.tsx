// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  EpisodeAccessState,
  EpisodeEntitlementSourceState,
} from "#lib/catalog";

import { EpisodeAccessReason } from "./episode-access-reason";

const {
  mockGetEpisodeViewer,
  mockGetMySeriesPurchaseState,
  mockResolveAccessToken,
} = vi.hoisted(() => ({
  mockGetEpisodeViewer: vi.fn(),
  mockGetMySeriesPurchaseState: vi.fn(),
  mockResolveAccessToken: vi.fn(),
}));

// `<Message>` and `getLocale()` are async Server Components / root-parameter
// reads that only the Next.js compiler can provide. The catalog is the real
// one, so the assertions stay on the copy a reader actually sees.
vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

vi.mock("#lib/locale", () => ({
  getLocale: () => Promise.resolve("en"),
}));

vi.mock("#lib/session", () => ({
  resolveAccessToken: mockResolveAccessToken,
}));

vi.mock("#lib/series-purchases", () => ({
  getMySeriesPurchaseState: mockGetMySeriesPurchaseState,
}));

vi.mock("#lib/catalog", () => ({
  getEpisodeViewer: mockGetEpisodeViewer,
  isPublicEpisodeBody: (access: EpisodeAccessState) => access === "free",
}));

const ENDS_AT = "2026-12-24T15:00:00Z";

/** What the reader's own read of the episode answers. */
const reads = (
  entitlementSource?: EpisodeEntitlementSourceState,
  entitlementEndsAt = ""
) => {
  mockGetEpisodeViewer.mockResolvedValue({
    ok: true,
    value: {
      entitlementEndsAt,
      entitlementSource,
      access: entitlementSource ? "entitled" : "locked",
      images: [],
    },
  });
};

/** Whether the reader owns the episode, as the read of the series answers. */
const owns = (owned: boolean) => {
  mockGetMySeriesPurchaseState.mockResolvedValue({
    holds: new Map(owned ? [["EP_010", { owned }]] : []),
    ok: true,
    ownedEpisodeIds: new Set(),
    remainder: null,
    signedIn: true,
  });
};

/** The price and the reader's line, as the texts they are made of. */
const renderLine = async ({
  access = "locked",
  isFreePeriodOpen = false,
  price = "¥110",
}: {
  access?: EpisodeAccessState;
  isFreePeriodOpen?: boolean;
  price?: string;
} = {}) => {
  const { container } = render(
    await EpisodeAccessReason({
      access,
      isFreePeriodOpen,
      checkoutSessionId: "",
      children: <span>{price}</span>,
      episodePublicId: "EP_010",
      seriesId: "SERIES_ID",
      seriesPublicId: "SERIES_001",
      tenantId: "TENANT_001",
      timeZone: "Asia/Tokyo",
    })
  );

  return [...container.children].map((element) => element.textContent);
};

beforeEach(() => {
  mockResolveAccessToken.mockResolvedValue("session-token");
  reads();
  owns(false);
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("EpisodeAccessReason", () => {
  it("says the episode is open to its author, in place of its price", async () => {
    reads("creator");

    await expect(renderLine()).resolves.toEqual(["Open to you as its author"]);
    expect(mockGetEpisodeViewer).toHaveBeenCalledWith(
      "TENANT_001",
      "SERIES_001",
      "EP_010",
      "session-token",
      "en",
      ""
    );
  });

  it("tells staff the episode is open through their role and that readers meet the gate, beside its price", async () => {
    reads("staff");

    await expect(renderLine()).resolves.toEqual([
      "¥110",
      "Open to you through your staff role. Readers see a purchase prompt here.",
    ]);
  });

  it("tells a reader who bought the episode for good that it is purchased with no expiry, in place of its price", async () => {
    reads("purchase");
    owns(true);

    await expect(renderLine()).resolves.toEqual([
      "Purchased",
      "Readable with no expiry",
    ]);
  });

  it("tells a reader whose purchase has a reading period until when it is readable, in the tenant's time zone", async () => {
    reads("purchase", ENDS_AT);
    owns(true);

    await expect(renderLine()).resolves.toEqual([
      "Purchased",
      expect.stringMatching(/^Readable until .*Dec.*25/u),
    ]);
  });

  it("says the episode is the reader's own while a free reading period is open on it, beside when that ends", async () => {
    owns(true);

    await expect(
      renderLine({
        access: "free",
        isFreePeriodOpen: true,
        price: "Free until Thu",
      })
    ).resolves.toEqual(["Free until Thu", "Purchased"]);
    expect(
      mockGetEpisodeViewer,
      "the body is answered as free to its owner too"
    ).not.toHaveBeenCalled();
  });

  it("says nothing more of a free episode to a reader who does not own it", async () => {
    await expect(
      renderLine({ access: "free", price: "Free" })
    ).resolves.toEqual(["Free"]);
  });

  it("says the episode is included in the reader's plan, in place of its price, and claims no end for a plan that renews", async () => {
    reads("subscription");

    await expect(renderLine()).resolves.toEqual(["Included in your plan"]);
  });

  it("says until when a plan set to cancel keeps the episode open", async () => {
    reads("subscription", ENDS_AT);

    await expect(renderLine()).resolves.toEqual([
      "Included in your plan",
      expect.stringMatching(/^Readable until .*Dec.*25/u),
    ]);
  });

  it("says a ticket opens the episode and until when, beside the price it costs again then", async () => {
    reads("access_ticket", ENDS_AT);

    await expect(renderLine()).resolves.toEqual([
      "¥110",
      "Open with a ticket",
      expect.stringMatching(/^Readable until .*Dec.*25/u),
    ]);
  });

  it("quotes no price to the holder of a ticket when their access has no end", async () => {
    reads("access_ticket");

    await expect(renderLine()).resolves.toEqual([
      "Open with a ticket",
      "Readable with no expiry",
    ]);
  });

  it("says the episode is rented and until when, beside the price it can still be bought for", async () => {
    reads("purchase", ENDS_AT);

    await expect(renderLine()).resolves.toEqual([
      "¥110",
      "Rented",
      expect.stringMatching(/^Readable until .*Dec.*25/u),
    ]);
  });

  it("does not call a rental what keeps the episode open with no end, as a plan beside it does", async () => {
    reads("purchase");

    await expect(renderLine()).resolves.toEqual(["Readable with no expiry"]);
  });

  it("does not guess whether a purchase is a rental when what the reader owns could not be read", async () => {
    reads("purchase", ENDS_AT);
    mockGetMySeriesPurchaseState.mockResolvedValue({
      message: "Could not read what you own.",
      ok: false,
    });

    await expect(renderLine()).resolves.toEqual([
      "¥110",
      expect.stringMatching(/^Readable until .*Dec.*25/u),
    ]);
  });

  it("quotes the price to a reader the episode is locked to", async () => {
    await expect(renderLine()).resolves.toEqual(["¥110"]);
  });

  it("quotes the price to a guest, without reading the body or the purchases", async () => {
    mockResolveAccessToken.mockResolvedValue("");

    await expect(renderLine()).resolves.toEqual(["¥110"]);
    expect(mockGetEpisodeViewer).not.toHaveBeenCalled();
    expect(mockGetMySeriesPurchaseState).not.toHaveBeenCalled();
  });

  it("leaves a failed read to the body", async () => {
    mockGetEpisodeViewer.mockResolvedValue({
      message: "Could not load the episode.",
      ok: false,
    });

    await expect(renderLine()).resolves.toEqual(["¥110"]);
  });
});
