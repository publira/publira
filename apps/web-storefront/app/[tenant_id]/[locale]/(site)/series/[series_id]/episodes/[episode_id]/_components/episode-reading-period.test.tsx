// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EpisodeReadingPeriod } from "./episode-reading-period";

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

vi.mock("#lib/catalog", () => ({
  getEpisodeViewer: mockGetEpisodeViewer,
  isPublicEpisodeBody: (access: string) => access === "free",
}));

vi.mock("#lib/series-purchases", () => ({
  getMySeriesPurchaseState: mockGetMySeriesPurchaseState,
}));

const UNLIMITED = "If purchased, readable with no expiry";

const ENDS_AT = "2027-01-04T11:30:00Z";

const props: Parameters<typeof EpisodeReadingPeriod>[0] = {
  access: "locked",
  checkoutSessionId: "",
  episodeId: "episode-10",
  episodePublicId: "EP_010",
  price: 120,
  readingPeriodHours: 0,
  seriesId: "series-1",
  seriesPublicId: "SERIES_001",
  tenantId: "TENANT_001",
};

const renderedText = async (overrides: Partial<typeof props> = {}) => {
  const { container } = render(
    <div>{await EpisodeReadingPeriod({ ...props, ...overrides })}</div>
  );

  return container.textContent;
};

const viewerHolds = (
  entitlementSource: string | undefined,
  entitlementEndsAt = ""
) => {
  mockGetEpisodeViewer.mockResolvedValue({
    ok: true,
    value: {
      entitlementEndsAt,
      entitlementSource,
      access: "entitled",
      images: [],
      previewPages: [],
    },
  });
};

const readerOwns = (...episodeIds: string[]) => {
  mockGetMySeriesPurchaseState.mockResolvedValue({
    ok: true,
    ownedEpisodeIds: new Set(episodeIds),
    remainder: null,
  });
};

describe("EpisodeReadingPeriod", () => {
  beforeEach(() => {
    mockResolveAccessToken.mockResolvedValue("session-token");
  });

  afterEach(() => {
    cleanup();
    vi.resetAllMocks();
  });

  it("says nothing of an episode whose price is 0, without asking who reads it", async () => {
    expect(await renderedText({ access: "free", price: 0 })).toBe("");
    expect(mockResolveAccessToken).not.toHaveBeenCalled();
  });

  it("tells a guest what buying the episode gives, without reading the body", async () => {
    mockResolveAccessToken.mockResolvedValue("");

    expect(await renderedText()).toBe(UNLIMITED);
    expect(mockGetEpisodeViewer).not.toHaveBeenCalled();
    expect(mockGetMySeriesPurchaseState).not.toHaveBeenCalled();
  });

  it("tells a signed-in reader who has not bought the episode for how long", async () => {
    mockGetEpisodeViewer.mockResolvedValue({
      ok: true,
      value: { access: "locked", entitlementEndsAt: "", images: [] },
    });

    expect(await renderedText({ readingPeriodHours: 72 })).toBe(
      "If purchased, readable for 72 hours"
    );
  });

  it("says nothing to a reader who bought the episode for good", async () => {
    viewerHolds("purchase");

    expect(await renderedText()).toBe("");
  });

  it("says nothing beside a rental the page calls readable with no expiry", async () => {
    // A renewing subscription or a staff role takes the rental's end away.
    viewerHolds("purchase");
    readerOwns();

    expect(await renderedText({ readingPeriodHours: 72 })).toBe("");
  });

  it("says nothing to a reader whose purchase is still inside its reading period", async () => {
    viewerHolds("purchase", ENDS_AT);
    readerOwns("episode-10");

    expect(await renderedText({ readingPeriodHours: 72 })).toBe("");
  });

  it("tells a reader holding a rental what buying the episode would give", async () => {
    viewerHolds("purchase", ENDS_AT);
    readerOwns("episode-9");

    expect(await renderedText()).toBe(UNLIMITED);
  });

  it("words the line as a term of buying to a reader whose ticket ends", async () => {
    viewerHolds("access_ticket", ENDS_AT);

    expect(await renderedText()).toBe(UNLIMITED);
  });

  it("says nothing to a reader whose ticket has no end", async () => {
    viewerHolds("access_ticket");

    expect(await renderedText({ readingPeriodHours: 72 })).toBe("");
  });

  it("says nothing to the episode's own author, whom it is not sold to", async () => {
    viewerHolds("creator");

    expect(await renderedText()).toBe("");
  });

  it.each([
    ["a subscriber", undefined],
    ["staff", "staff"],
  ])("tells %s what buying the episode gives", async (_, source) => {
    viewerHolds(source);

    expect(await renderedText()).toBe(UNLIMITED);
  });

  it("tells an owner apart while the episode is free to everyone", async () => {
    readerOwns("episode-10");

    expect(await renderedText({ access: "free" })).toBe("");

    readerOwns();

    expect(await renderedText({ access: "free" })).toBe(UNLIMITED);
    expect(mockGetEpisodeViewer).not.toHaveBeenCalled();
  });

  it("says nothing when what the reader holds could not be read", async () => {
    mockGetEpisodeViewer.mockResolvedValue({ message: "Failed.", ok: false });

    expect(await renderedText()).toBe("");

    viewerHolds("purchase", ENDS_AT);
    mockGetMySeriesPurchaseState.mockResolvedValue({
      message: "Failed.",
      ok: false,
    });

    expect(await renderedText()).toBe("");
  });
});
