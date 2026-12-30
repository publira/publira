// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { EpisodePrice } from "./episode-price";

// `<Message>` resolves the locale through `next/root-params`, which only the
// Next.js compiler can provide. The catalog is the real one, so the assertions
// stay on the copy a reader actually sees.
vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

afterEach(cleanup);

const sellsEverywhere = {
  app: true,
  currency: "JPY",
  paymentProviders: [],
  taxIncluded: false,
  web: true,
};

describe("EpisodePrice", () => {
  it("quotes the price of an episode the web sells", () => {
    render(
      <EpisodePrice
        sales={sellsEverywhere}
        locale="en"
        price={1200}
        purchaseSurface="all"
      />
    );

    expect(screen.getByText("¥1,200")).toBeDefined();
  });

  it("says that an episode sold in the app alone is sold there", () => {
    render(
      <EpisodePrice
        sales={sellsEverywhere}
        locale="en"
        price={1200}
        purchaseSurface="app"
      />
    );

    expect(screen.getByText("Sold in the app")).toBeDefined();
    expect(screen.queryByText("¥1,200")).toBeNull();
  });

  it("quotes the price of an episode sold in the app alone while the app cannot sell it", () => {
    render(
      <EpisodePrice
        sales={{
          app: false,
          currency: "JPY",
          paymentProviders: [],
          taxIncluded: false,
          web: true,
        }}
        locale="en"
        price={1200}
        purchaseSurface="app"
      />
    );

    expect(screen.getByText("¥1,200")).toBeDefined();
    expect(screen.queryByText("Sold in the app")).toBeNull();
  });

  it("says that an episode sold on both is sold in the app while only the app can sell it", () => {
    render(
      <EpisodePrice
        locale="en"
        price={1200}
        purchaseSurface="all"
        sales={{
          app: true,
          currency: "JPY",
          paymentProviders: [],
          taxIncluded: false,
          web: false,
        }}
      />
    );

    expect(screen.getByText("Sold in the app")).toBeDefined();
    expect(screen.queryByText("¥1,200")).toBeNull();
  });

  it("quotes the price of an episode nobody can sell right now", () => {
    render(
      <EpisodePrice
        locale="en"
        price={1200}
        purchaseSurface="all"
        sales={{
          app: false,
          currency: "JPY",
          paymentProviders: [],
          taxIncluded: false,
          web: false,
        }}
      />
    );

    expect(screen.getByText("¥1,200")).toBeDefined();
  });

  it("says until when a priced episode is free instead of quoting its price", () => {
    render(
      <EpisodePrice
        sales={sellsEverywhere}
        freeUntil="2026-10-11T14:59:00Z"
        locale="en"
        price={1200}
        purchaseSurface="all"
        timeZone="Asia/Tokyo"
      />
    );

    expect(screen.getByText("Free until Sun, Oct 11, 11:59 PM")).toBeDefined();
    expect(screen.queryByText("¥1,200")).toBeNull();
  });

  it("says only that a priced episode the free-after-publication rule opened is free", () => {
    render(
      <EpisodePrice
        sales={sellsEverywhere}
        freeUntil="9999-12-31T00:00:00Z"
        locale="en"
        price={1200}
        purchaseSurface="all"
        timeZone="Asia/Tokyo"
      />
    );

    expect(screen.getByText("Free")).toBeDefined();
    expect(screen.queryByText(/^Free until/u)).toBeNull();
    expect(screen.queryByText("¥1,200")).toBeNull();
  });

  it("quotes the price once no free reading period is open", () => {
    render(
      <EpisodePrice
        sales={sellsEverywhere}
        freeUntil={undefined}
        locale="en"
        price={1200}
        purchaseSurface="all"
        timeZone="Asia/Tokyo"
      />
    );

    expect(screen.getByText("¥1,200")).toBeDefined();
  });

  describe("an episode under a campaign", () => {
    const campaign = { endsAt: "2026-10-11T14:59:00Z", price: 800 };

    it("quotes the campaign price beside the regular one, and until when", () => {
      const { container } = render(
        <EpisodePrice
          campaign={campaign}
          locale="en"
          price={1200}
          purchaseSurface="all"
          sales={sellsEverywhere}
          timeZone="Asia/Tokyo"
        />
      );

      expect(screen.getByText("¥800")).toBeDefined();
      expect(container.querySelector("s")?.textContent).toContain("¥1,200");
      expect(
        screen.getByText("Sale until Sun, Oct 11, 11:59 PM")
      ).toBeDefined();
    });

    it("says until when it is free instead, while a free period is open over the campaign", () => {
      render(
        <EpisodePrice
          campaign={campaign}
          freeUntil="2026-10-11T14:59:00Z"
          locale="en"
          price={1200}
          purchaseSurface="all"
          sales={sellsEverywhere}
          timeZone="Asia/Tokyo"
        />
      );

      expect(
        screen.getByText("Free until Sun, Oct 11, 11:59 PM")
      ).toBeDefined();
      expect(screen.queryByText("¥800")).toBeNull();
    });

    it("says that it is sold in the app rather than quote a price the web cannot take", () => {
      render(
        <EpisodePrice
          campaign={campaign}
          locale="en"
          price={1200}
          purchaseSurface="app"
          sales={sellsEverywhere}
          timeZone="Asia/Tokyo"
        />
      );

      expect(screen.getByText("Sold in the app")).toBeDefined();
      expect(screen.queryByText("¥800")).toBeNull();
    });

    it("calls a neighbouring episode free when it is, whatever campaign it has", () => {
      render(
        <EpisodePrice
          campaign={campaign}
          locale="en"
          price={0}
          purchaseSurface="all"
          sales={sellsEverywhere}
          timeZone="Asia/Tokyo"
        />
      );

      expect(screen.getByText("Free")).toBeDefined();
    });
  });

  it("quotes the price in the tenant's currency, from its minor unit", () => {
    render(
      <EpisodePrice
        locale="en"
        price={499}
        purchaseSurface="all"
        sales={{ ...sellsEverywhere, currency: "USD" }}
      />
    );

    expect(screen.getByText("$4.99")).toBeDefined();
  });

  it("says a quoted price includes tax while the tenant states a rate", () => {
    const { container } = render(
      <EpisodePrice
        locale="en"
        price={1200}
        purchaseSurface="all"
        sales={{ ...sellsEverywhere, taxIncluded: true }}
      />
    );

    expect(container.textContent).toBe("¥1,200incl. tax");
  });

  it("says nothing of tax beside a free episode or one sold in the app", () => {
    const sales = { ...sellsEverywhere, taxIncluded: true };

    const { rerender } = render(
      <EpisodePrice locale="en" price={0} purchaseSurface="all" sales={sales} />
    );

    expect(screen.queryByText("incl. tax")).toBeNull();

    rerender(
      <EpisodePrice
        locale="en"
        price={1200}
        purchaseSurface="app"
        sales={sales}
      />
    );

    expect(screen.queryByText("incl. tax")).toBeNull();
  });

  it("quotes no price while the tenant's currency is unknown", () => {
    const { container } = render(
      <EpisodePrice
        locale="en"
        price={1200}
        purchaseSurface="all"
        sales={{
          app: false,
          currency: null,
          paymentProviders: [],
          taxIncluded: false,
          web: false,
        }}
      />
    );

    expect(container.textContent).toBe("");
  });

  it("calls a free episode free wherever it is sold", () => {
    render(
      <EpisodePrice
        sales={sellsEverywhere}
        locale="en"
        price={0}
        purchaseSurface="app"
      />
    );

    expect(screen.getByText("Free")).toBeDefined();
  });
});
