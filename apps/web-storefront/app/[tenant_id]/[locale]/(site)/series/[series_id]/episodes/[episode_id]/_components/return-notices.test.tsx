// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CheckoutNotice } from "./checkout-notice";
import { CoinsNotice } from "./coins-notice";
import { WaitFreeNotice } from "./wait-free-notice";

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

vi.mock("#lib/purchases", () => ({ findMyEpisodePurchase: vi.fn() }));

const EPISODE_PATH = "/en/series/SERIES_001/episodes/EPISODE_001";

const address = () => window.location.pathname + window.location.search;

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

const checkoutNotice = (
  checkout: "" | "cancelled" | "error" | "success",
  coinPack = ""
) => (
  <CheckoutNotice
    checkout={checkout}
    coinName="Points"
    coinPack={coinPack}
    episodePublicId="EPISODE_001"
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
      <WaitFreeNotice key="wait-free" waitFree="error" />,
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
