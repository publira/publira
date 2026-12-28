// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CampaignPrice } from "./campaign-price";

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

/** 23:59 on Sunday 11 October in Tokyo, and 07:59 that morning in Los Angeles. */
const campaign = { endsAt: "2026-10-11T14:59:00Z", price: 800 };

describe("CampaignPrice", () => {
  it("Quotes the campaign price, with the regular one struck through and named for a screen reader", () => {
    const { container } = render(
      <CampaignPrice
        campaign={campaign}
        currency="USD"
        locale="en"
        price={1200}
        taxIncluded={false}
        timeZone="Asia/Tokyo"
      />
    );

    expect(screen.getByText("$8.00")).toBeDefined();
    const regular = container.querySelector("s");
    expect(regular?.textContent).toBe("Regular price $12.00");
    expect(regular?.querySelector(".sr-only")?.textContent).toBe(
      "Regular price "
    );
  });

  it("Says the campaign price includes tax while the tenant states a rate", () => {
    const { rerender } = render(
      <CampaignPrice
        campaign={campaign}
        currency="JPY"
        locale="en"
        price={1200}
        taxIncluded
        timeZone="Asia/Tokyo"
      />
    );

    expect(screen.getByText("incl. tax")).toBeDefined();

    rerender(
      <CampaignPrice
        campaign={campaign}
        currency="JPY"
        locale="en"
        price={1200}
        taxIncluded={false}
        timeZone="Asia/Tokyo"
      />
    );

    expect(screen.queryByText("incl. tax")).toBeNull();
  });

  it("Writes the end of the campaign in the tenant's time zone", () => {
    const { rerender } = render(
      <CampaignPrice
        campaign={campaign}
        currency="JPY"
        locale="en"
        price={1200}
        taxIncluded={false}
        timeZone="Asia/Tokyo"
      />
    );

    expect(screen.getByText("Sale until Sun, Oct 11, 11:59 PM")).toBeDefined();

    rerender(
      <CampaignPrice
        campaign={campaign}
        currency="JPY"
        locale="en"
        price={1200}
        taxIncluded={false}
        timeZone="America/Los_Angeles"
      />
    );

    expect(screen.getByText("Sale until Sun, Oct 11, 7:59 AM")).toBeDefined();
  });

  it("Marks the end up as a machine-readable instant", () => {
    const { container } = render(
      <CampaignPrice
        campaign={campaign}
        currency="JPY"
        locale="en"
        price={1200}
        taxIncluded={false}
        timeZone="Asia/Tokyo"
      />
    );

    expect(container.querySelector("time")?.getAttribute("datetime")).toBe(
      campaign.endsAt
    );
  });
});
