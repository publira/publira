// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderServerTree } from "#lib/render-server-tree";

import { CheckoutNotice } from "./checkout-notice";
import { CoinsNotice } from "./coins-notice";
import { WaitFreeNotice } from "./wait-free-notice";

const {
  mockFindMyEpisodePurchase,
  mockGetEpisodeViewer,
  mockGetMyWaitFreeTicketState,
} = vi.hoisted(() => ({
  mockFindMyEpisodePurchase: vi.fn(),
  mockGetEpisodeViewer: vi.fn(),
  mockGetMyWaitFreeTicketState: vi.fn(),
}));

vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

vi.mock("#lib/locale", () => ({ getLocale: () => "en" }));

vi.mock("#components/locale-link", () => ({ LocaleLink: () => null }));

vi.mock("#lib/purchases", () => ({
  findMyEpisodePurchase: mockFindMyEpisodePurchase,
}));

vi.mock("#lib/catalog", () => ({ getEpisodeViewer: mockGetEpisodeViewer }));

vi.mock("#lib/wait-free", () => ({
  getMyWaitFreeTicketState: mockGetMyWaitFreeTicketState,
}));

vi.mock("#lib/session", () => ({
  resolveAccessToken: () => Promise.resolve("access-token"),
}));

const EPISODE_PATH = "/en/series/SERIES_001/episodes/EPISODE_001";

const address = () => window.location.pathname + window.location.search;

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  window.history.replaceState(null, "", "/");
});

const waitFreeNotice = (waitFree: "" | "error" | "used") => (
  <WaitFreeNotice
    episodeId="EPISODE_ID"
    key="wait-free"
    seriesId="SERIES_ID"
    tenantId="tenant-1"
    timeZone="Asia/Tokyo"
    waitFree={waitFree}
  />
);

const checkoutNotice = (
  checkout: "" | "cancelled" | "error" | "success",
  coinPack = ""
) => (
  <CheckoutNotice
    checkout={checkout}
    checkoutSessionId="cs_test_1"
    coinName="Points"
    coinPack={coinPack}
    episodePublicId="EPISODE_001"
    seriesPublicId="SERIES_001"
    tenantId="tenant-1"
  />
);

describe("the episode's return notices", () => {
  it.each([
    [
      "a cancelled checkout",
      "checkout=cancelled",
      checkoutNotice("cancelled"),
      "The purchase was cancelled",
    ],
    [
      "a pack that was paid for",
      "checkout=success&coin_pack=PACK_001&session_id=cs_test_1",
      checkoutNotice("success", "PACK_001"),
      "Your Points are added",
    ],
    [
      "a refused coin payment",
      "coins=price_changed",
      <CoinsNotice coinName="Points" coins="price_changed" key="coins" />,
      "price",
    ],
    [
      "a refused wait-for-free ticket",
      "wait_free=error",
      waitFreeNotice("error"),
      "ticket",
    ],
  ])("words %s, and takes its query off the URL", (_, query, notice, copy) => {
    window.history.replaceState(null, "", `${EPISODE_PATH}?${query}`);

    render(notice);

    expect(screen.getByText(new RegExp(copy, "u"))).toBeTruthy();
    expect(address()).toBe(EPISODE_PATH);
  });

  it("leaves the URL alone when there is nothing to say", () => {
    window.history.replaceState(null, "", `${EPISODE_PATH}?session_id=other`);

    const { container } = render(checkoutNotice(""));

    expect(container.textContent).toBe("");
    expect(address()).toBe(`${EPISODE_PATH}?session_id=other`);
  });
});

const viewer = (access: string, entitlementSource?: string) => ({
  ok: true,
  value: { access, entitlementSource },
});

const renderPaid = () => renderServerTree(checkoutNotice("success"));

describe("the episode's notice of a paid checkout", () => {
  const COMPLETE = "Your purchase is complete.";

  const CONFIRMING =
    "We are confirming your payment. The episode opens once the purchase is applied.";

  const UNREAD = { message: "Unavailable.", ok: false };

  beforeEach(() => {
    mockFindMyEpisodePurchase.mockReset();
    mockFindMyEpisodePurchase.mockResolvedValue({ ok: true, purchase: null });
    mockGetEpisodeViewer.mockReset();
    mockGetEpisodeViewer.mockResolvedValue(viewer("locked"));
  });

  it("says the purchase is complete, and what was paid, once it is recorded", async () => {
    mockFindMyEpisodePurchase.mockResolvedValue({
      ok: true,
      purchase: {
        currency: "JPY",
        listPrice: 300,
        priceAtPurchase: 300,
        promotionCode: "",
      },
    });

    await renderPaid();

    expect(screen.getByText(COMPLETE)).toBeTruthy();
    expect(screen.getByText("Amount paid")).toBeTruthy();
    expect(screen.getByText("¥300")).toBeTruthy();
    expect(screen.queryByText(CONFIRMING)).toBeNull();
  });

  it("says the purchase is complete when it opens the body but the purchases could not be read", async () => {
    mockFindMyEpisodePurchase.mockResolvedValue(UNREAD);
    mockGetEpisodeViewer.mockResolvedValue(viewer("entitled", "purchase"));

    await renderPaid();

    expect(screen.getByText(COMPLETE)).toBeTruthy();
    expect(screen.queryByText("Amount paid")).toBeNull();
    expect(screen.queryByText(CONFIRMING)).toBeNull();
  });

  it.each([
    ["the episode is still locked", viewer("locked")],
    ["the body is open by a staff role", viewer("entitled", "staff")],
    ["the episode could not be read", UNREAD],
  ])(
    "says the payment is being confirmed while %s",
    async (_, episodeViewer) => {
      mockGetEpisodeViewer.mockResolvedValue(episodeViewer);

      await renderPaid();

      expect(screen.getByText(CONFIRMING)).toBeTruthy();
      expect(screen.queryByText(COMPLETE)).toBeNull();
      expect(screen.queryByText("Amount paid")).toBeNull();
    }
  );

  it("says the purchase could not be checked when the purchases could not be read and no purchase opens the body", async () => {
    mockFindMyEpisodePurchase.mockResolvedValue(UNREAD);

    await renderPaid();

    expect(screen.getByText("Could not check your purchase")).toBeTruthy();
    expect(screen.getByText("Unavailable.")).toBeTruthy();
    expect(screen.queryByText(CONFIRMING)).toBeNull();
    expect(screen.queryByText(COMPLETE)).toBeNull();
  });
});

describe("the episode's notice of a used wait-for-free ticket", () => {
  const NEXT_READY = "Your next free ticket is ready on Tue, Oct 6, 12:00 PM.";

  const STAYS_OPEN =
    "You used your free ticket. This episode stays open until Thu, Oct 8, 1:00 PM.";

  const openUntil = new Map([["EPISODE_ID", "2026-10-08T04:00:00Z"]]);

  beforeEach(() => {
    mockGetMyWaitFreeTicketState.mockReset();
  });

  it("says until when the episode is open and when the next ticket is ready, in the tenant's time zone", async () => {
    mockGetMyWaitFreeTicketState.mockResolvedValue({
      ok: true,
      value: {
        openUntil,
        nextAvailableAt: "2026-10-06T03:00:00Z",
        ready: false,
      },
    });

    await renderServerTree(waitFreeNotice("used"));

    expect(screen.getByText(STAYS_OPEN)).toBeTruthy();
    expect(screen.getByText(NEXT_READY)).toBeTruthy();
  });

  it("names no next ticket once it is ready", async () => {
    mockGetMyWaitFreeTicketState.mockResolvedValue({
      ok: true,
      value: { openUntil, ready: true },
    });

    await renderServerTree(waitFreeNotice("used"));

    expect(screen.getByText(STAYS_OPEN)).toBeTruthy();
    expect(screen.queryByText(/next free ticket/u)).toBeNull();
  });

  it.each([
    ["a guest", null],
    [
      "a reader whose ticket opened another episode",
      {
        nextAvailableAt: "2026-10-06T03:00:00Z",
        openUntil: new Map([["OTHER_EPISODE", "2026-10-08T04:00:00Z"]]),
        ready: false,
      },
    ],
  ])("says nothing to %s who follows the link", async (_, value) => {
    mockGetMyWaitFreeTicketState.mockResolvedValue({ ok: true, value });

    await renderServerTree(waitFreeNotice("used"));

    expect(document.body.textContent).toBe("");
  });

  it("says the ticket could not be checked when its state could not be read", async () => {
    mockGetMyWaitFreeTicketState.mockResolvedValue({
      message: "Your free ticket for this series could not be checked.",
      ok: false,
    });

    await renderServerTree(waitFreeNotice("used"));

    expect(screen.getByRole("status").textContent).toBe(
      "Your free ticket for this series could not be checked."
    );
  });
});
