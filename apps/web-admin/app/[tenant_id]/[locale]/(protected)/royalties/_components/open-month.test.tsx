// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { RoyaltyLine } from "#lib/royalty-lines";

import { OpenMonth } from "./open-month";

vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

// The button carries a Server Action and is covered by its own test; here it
// only has to show what the confirmation will say, so the confirmation's slots
// render outside the dialog that would otherwise keep them closed.
vi.mock("./close-statement-button", () => ({
  CloseStatementButton: ({
    children,
    period,
  }: {
    children: ReactNode;
    period: string;
  }) => (
    <div data-period={period} data-testid="close-button">
      {children}
    </div>
  ),
}));

vi.mock("@publira/ui-components/confirm-dialog", () => ({
  Description: ({ children }: { children: ReactNode }) => <p>{children}</p>,
  Title: ({ children }: { children: ReactNode }) => <p>{children}</p>,
}));

const line = (
  lineNumber: number,
  creatorPublicId: string,
  creatorName: string,
  overrides: Partial<RoyaltyLine> = {}
): RoyaltyLine => ({
  adjustedPeriod: "",
  creatorName,
  creatorPublicId,
  episodeTitle: "Episode 1",
  grossAmount: 5000n,
  lineNumber,
  payoutAmount: 1500n,
  refundedAmount: 0n,
  roleName: "Artist",
  saleCount: 10,
  seriesTitle: "Series A",
  shareBps: 3000,
  source: "sale",
  taxAmount: null,
  taxRateBps: null,
  ...overrides,
});

const lines = [
  line(1, "ARTIST", "Aki"),
  line(2, "WRITER", "Ben", {
    payoutAmount: 1000n,
    roleName: "",
    shareBps: 2000,
  }),
  line(3, "ARTIST", "Aki", {
    episodeTitle: "Episode 2",
    grossAmount: 2000n,
    payoutAmount: 450n,
    refundedAmount: 500n,
  }),
];

const totals = {
  adjustment: 0n,
  gross: 7000n,
  payout: 2950n,
  refunded: 500n,
  tax: null,
  withholding: null,
};

afterEach(() => {
  cleanup();
});

describe("OpenMonth", () => {
  it("states the month, the instants it counts sales between, and its totals", () => {
    render(
      <OpenMonth
        creatorSubtotals={[]}
        withholdingRateBps={null}
        closeState={{ kind: "ready" }}
        endsAt="2026-08-31T15:00:00Z"
        lines={lines}
        currency="JPY"
        locale="en"
        period="2026-08"
        startsAt="2026-07-31T15:00:00Z"
        tenantId="TENANT001"
        timeZone="Asia/Tokyo"
        totals={totals}
      />
    );

    expect(screen.getByText("Open month: August 2026")).toBeDefined();
    expect(
      screen.getByText(
        "Sales from Aug 1, 2026, 12:00 AM up to Sep 1, 2026, 12:00 AM, in the tenant's time zone (Asia/Tokyo). The figures keep changing until the month is closed."
      )
    ).toBeDefined();
    expect(screen.getByText("¥7,000")).toBeDefined();
    expect(screen.getByText("¥500", { selector: "dd" })).toBeDefined();
    expect(screen.getByText("¥2,950")).toBeDefined();
  });

  it("states the totals in the tenant's currency, from its minor unit", () => {
    render(
      <OpenMonth
        creatorSubtotals={[]}
        withholdingRateBps={null}
        closeState={{ kind: "ready" }}
        currency="USD"
        endsAt="2026-08-31T15:00:00Z"
        lines={lines}
        locale="en"
        period="2026-08"
        startsAt="2026-07-31T15:00:00Z"
        tenantId="TENANT001"
        timeZone="Asia/Tokyo"
        totals={totals}
      />
    );

    expect(screen.getByText("$70.00")).toBeDefined();
    expect(screen.getByText("$29.50")).toBeDefined();
  });

  it("groups the digits of a line's sale count", () => {
    render(
      <OpenMonth
        creatorSubtotals={[]}
        withholdingRateBps={null}
        closeState={{ kind: "ready" }}
        currency="JPY"
        endsAt="2026-08-31T15:00:00Z"
        lines={[line(1, "ARTIST", "Aki", { saleCount: 12_345 })]}
        locale="en"
        period="2026-08"
        startsAt="2026-07-31T15:00:00Z"
        tenantId="TENANT001"
        timeZone="Asia/Tokyo"
        totals={totals}
      />
    );

    expect(screen.getByRole("cell", { name: "12,345" })).toBeDefined();
  });

  it("states a start the closed month before it set in another zone", () => {
    // March was closed in Asia/Tokyo and the zone then changed to UTC, so
    // April starts where March ended rather than at its own UTC midnight.
    render(
      <OpenMonth
        creatorSubtotals={[]}
        withholdingRateBps={null}
        closeState={{ kind: "ready" }}
        endsAt="2026-05-01T00:00:00Z"
        lines={lines}
        currency="JPY"
        locale="en"
        period="2026-04"
        startsAt="2026-03-31T15:00:00Z"
        tenantId="TENANT001"
        timeZone="UTC"
        totals={totals}
      />
    );

    expect(
      screen.getByText(
        "Sales from Mar 31, 2026, 3:00 PM up to May 1, 2026, 12:00 AM, in the tenant's time zone (UTC). The figures keep changing until the month is closed."
      )
    ).toBeDefined();
  });

  it("offers the month as a provisional CSV, and says its amounts may change", () => {
    render(
      <OpenMonth
        creatorSubtotals={[]}
        withholdingRateBps={null}
        closeState={{ kind: "ready" }}
        endsAt="2026-08-31T15:00:00Z"
        lines={lines}
        currency="JPY"
        locale="en"
        period="2026-08"
        startsAt="2026-07-31T15:00:00Z"
        tenantId="TENANT001"
        timeZone="Asia/Tokyo"
        totals={totals}
      />
    );

    expect(
      screen.getByRole("link", { name: "Provisional CSV" }).getAttribute("href")
    ).toBe("/api/v1/royalties/previews/2026-08/csv");
    expect(
      screen.getByText(
        "The amounts may change until the month is closed. The final CSV is on the closed statement."
      )
    ).toBeDefined();
    expect(screen.queryByRole("link", { name: "Download CSV" })).toBeNull();
  });

  it("groups the lines by author with a subtotal each", () => {
    render(
      <OpenMonth
        creatorSubtotals={[]}
        withholdingRateBps={null}
        closeState={{ kind: "ready" }}
        endsAt="2026-08-31T15:00:00Z"
        lines={lines}
        currency="JPY"
        locale="en"
        period="2026-08"
        startsAt="2026-07-31T15:00:00Z"
        tenantId="TENANT001"
        timeZone="UTC"
        totals={totals}
      />
    );

    const groups = screen.getAllByRole("rowgroup").slice(1);
    expect(groups).toHaveLength(2);

    const aki = within(groups[0]);
    expect(aki.getByRole("rowheader", { name: "Aki" })).toBeDefined();
    expect(aki.getByText("Episode 2")).toBeDefined();
    expect(aki.getByText("¥1,950")).toBeDefined();

    const ben = within(groups[1]);
    expect(ben.getByRole("rowheader", { name: "Ben" })).toBeDefined();
    expect(ben.getByText("20%")).toBeDefined();
    expect(ben.getByText("—")).toBeDefined();
  });

  it("marks an adjustment with the month it takes refunds back from, and nets it into the subtotal", () => {
    render(
      <OpenMonth
        creatorSubtotals={[]}
        withholdingRateBps={null}
        closeState={{ kind: "ready" }}
        endsAt="2026-08-31T15:00:00Z"
        lines={[
          line(1, "ARTIST", "Aki"),
          line(2, "ARTIST", "Aki", {
            adjustedPeriod: "2026-07",
            grossAmount: -500n,
            payoutAmount: -150n,
            saleCount: -1,
          }),
        ]}
        currency="JPY"
        locale="en"
        period="2026-08"
        startsAt="2026-07-31T15:00:00Z"
        tenantId="TENANT001"
        timeZone="UTC"
        totals={{
          adjustment: -500n,
          gross: 5000n,
          payout: 1350n,
          refunded: 0n,
          tax: null,
          withholding: null,
        }}
      />
    );

    expect(screen.getByText("-¥500", { selector: "dd" })).toBeDefined();
    const aki = within(screen.getAllByRole("rowgroup")[1]);
    const rows = aki.getAllByRole("row");
    expect(within(rows[1]).queryByText(/Refund adjustment/u)).toBeNull();
    expect(
      within(rows[2]).getByText("Refund adjustment for July 2026")
    ).toBeDefined();
    expect(within(rows[2]).getByText("-¥150")).toBeDefined();
    expect(aki.getByText("¥1,350")).toBeDefined();
  });

  it("marks a subscription line and subtotals an author's sales and subscription shares apart", () => {
    render(
      <OpenMonth
        creatorSubtotals={[]}
        withholdingRateBps={null}
        closeState={{ kind: "ready" }}
        endsAt="2026-08-31T15:00:00Z"
        lines={[
          line(1, "ARTIST", "Aki"),
          line(2, "WRITER", "Ben", { payoutAmount: 1000n }),
          line(3, "ARTIST", "Aki", {
            grossAmount: 980n,
            payoutAmount: 294n,
            saleCount: 1,
            source: "subscription",
          }),
        ]}
        currency="JPY"
        locale="en"
        period="2026-08"
        startsAt="2026-07-31T15:00:00Z"
        tenantId="TENANT001"
        timeZone="UTC"
        totals={{
          adjustment: 0n,
          gross: 5980n,
          payout: 2794n,
          refunded: 0n,
          tax: null,
          withholding: null,
        }}
      />
    );

    const [aki, ben] = screen
      .getAllByRole("rowgroup")
      .slice(1)
      .map((group) => within(group));

    const rows = aki?.getAllByRole("row") ?? [];
    expect(within(rows[1]).queryByText("Subscription share")).toBeNull();
    expect(within(rows[2]).getByText("Subscription share")).toBeDefined();
    expect(within(rows[3]).getByText("Sales subtotal")).toBeDefined();
    expect(within(rows[3]).getByText("¥1,500")).toBeDefined();
    expect(within(rows[4]).getByText("Subscription subtotal")).toBeDefined();
    expect(within(rows[4]).getByText("¥294")).toBeDefined();
    expect(within(rows[5]).getByText("Subtotal")).toBeDefined();
    expect(within(rows[5]).getByText("¥1,794")).toBeDefined();
    expect(ben?.queryByText("Sales subtotal")).toBeNull();
    expect(ben?.getByText("Subtotal")).toBeDefined();
  });

  it("marks a tip line and subtotals an author's sales and tips apart", () => {
    render(
      <OpenMonth
        creatorSubtotals={[]}
        withholdingRateBps={null}
        closeState={{ kind: "ready" }}
        endsAt="2026-08-31T15:00:00Z"
        lines={[
          line(1, "ARTIST", "Aki"),
          line(2, "ARTIST", "Aki", {
            grossAmount: 300n,
            payoutAmount: 90n,
            saleCount: 1,
            source: "tip",
          }),
          line(3, "ARTIST", "Aki", {
            adjustedPeriod: "2026-07",
            grossAmount: -100n,
            payoutAmount: -30n,
            saleCount: -1,
            source: "tip",
          }),
        ]}
        currency="JPY"
        locale="en"
        period="2026-08"
        startsAt="2026-07-31T15:00:00Z"
        tenantId="TENANT001"
        timeZone="UTC"
        totals={{
          adjustment: -100n,
          gross: 5300n,
          payout: 1560n,
          refunded: 0n,
          tax: null,
          withholding: null,
        }}
      />
    );

    const [aki] = screen
      .getAllByRole("rowgroup")
      .slice(1)
      .map((group) => within(group));

    const rows = aki?.getAllByRole("row") ?? [];
    expect(within(rows[1]).queryByText("Tip")).toBeNull();
    expect(within(rows[2]).getByText("Tip")).toBeDefined();
    expect(within(rows[3]).getByText("Tip")).toBeDefined();
    expect(
      within(rows[3]).getByText("Refund adjustment for July 2026")
    ).toBeDefined();
    expect(within(rows[4]).getByText("Sales subtotal")).toBeDefined();
    expect(within(rows[4]).getByText("¥1,500")).toBeDefined();
    expect(within(rows[5]).getByText("Tip subtotal")).toBeDefined();
    expect(within(rows[5]).getByText("¥60")).toBeDefined();
    expect(aki?.queryByText("Subscription subtotal")).toBeNull();
    expect(within(rows[6]).getByText("Subtotal")).toBeDefined();
    expect(within(rows[6]).getByText("¥1,560")).toBeDefined();
  });

  it("asks to confirm the period and total payout of a month ready to close", () => {
    render(
      <OpenMonth
        creatorSubtotals={[]}
        withholdingRateBps={null}
        closeState={{ kind: "ready" }}
        endsAt="2026-08-31T15:00:00Z"
        lines={lines}
        currency="JPY"
        locale="en"
        period="2026-08"
        startsAt="2026-07-31T15:00:00Z"
        tenantId="TENANT001"
        timeZone="UTC"
        totals={totals}
      />
    );

    const button = screen.getByTestId("close-button");
    expect(button.dataset.period).toBe("2026-08");
    expect(within(button).getByText("Close August 2026?")).toBeDefined();
    expect(
      within(button).getByText(
        "The payout to authors, ¥2,950 in total, will be fixed in a statement. A closed month cannot be reopened."
      )
    ).toBeDefined();
  });

  it("says when an automatic month closes and offers no close", () => {
    render(
      <OpenMonth
        creatorSubtotals={[]}
        withholdingRateBps={null}
        closeState={{ closeDate: "2026-09-05", kind: "automatic" }}
        endsAt="2026-08-31T15:00:00Z"
        lines={lines}
        currency="JPY"
        locale="en"
        period="2026-08"
        startsAt="2026-07-31T15:00:00Z"
        tenantId="TENANT001"
        timeZone="UTC"
        totals={totals}
      />
    );

    expect(
      screen.getByText("This month closes automatically on Sep 5, 2026.")
    ).toBeDefined();
    expect(screen.queryByTestId("close-button")).toBeNull();
  });

  it("says when a running month can be closed and offers no close yet", () => {
    render(
      <OpenMonth
        creatorSubtotals={[]}
        withholdingRateBps={null}
        closeState={{ kind: "in-progress", lastDay: "2026-09-30" }}
        endsAt="2026-08-31T15:00:00Z"
        lines={[]}
        currency="JPY"
        locale="en"
        period="2026-09"
        startsAt="2026-07-31T15:00:00Z"
        tenantId="TENANT001"
        timeZone="UTC"
        totals={{
          adjustment: 0n,
          gross: 0n,
          payout: 0n,
          refunded: 0n,
          tax: null,
          withholding: null,
        }}
      />
    );

    expect(
      screen.getByText(
        "This month is still in progress. It can be closed after Sep 30, 2026."
      )
    ).toBeDefined();
    expect(screen.queryByTestId("close-button")).toBeNull();
    expect(screen.getByText("No sales this month")).toBeDefined();
  });

  it("keeps the columns it always had for a month that states no tax", () => {
    render(
      <OpenMonth
        closeState={{ kind: "ready" }}
        creatorSubtotals={[
          {
            creatorName: "Aki",
            creatorPublicId: "ARTIST",
            payoutAmount: 1950n,
            taxAmount: null,
            withholdingAmount: null,
          },
        ]}
        currency="JPY"
        endsAt="2026-08-31T15:00:00Z"
        lines={lines}
        locale="en"
        period="2026-08"
        startsAt="2026-07-31T15:00:00Z"
        tenantId="TENANT001"
        timeZone="Asia/Tokyo"
        totals={totals}
        withholdingRateBps={null}
      />
    );

    expect(screen.queryByRole("columnheader", { name: "Tax rate" })).toBeNull();
    expect(screen.queryByText("Tax in payouts")).toBeNull();
    expect(screen.queryByText("Payouts by author")).toBeNull();
  });

  it("states each line's rate and tax, the month's tax and withholding, and each Author's", () => {
    render(
      <OpenMonth
        closeState={{ kind: "ready" }}
        creatorSubtotals={[
          {
            creatorName: "Aki",
            creatorPublicId: "ARTIST",
            payoutAmount: 1950n,
            taxAmount: 136n,
            withholdingAmount: 185n,
          },
          {
            creatorName: "Ben",
            creatorPublicId: "WRITER",
            payoutAmount: 1000n,
            taxAmount: null,
            withholdingAmount: 102n,
          },
        ]}
        currency="JPY"
        endsAt="2026-08-31T15:00:00Z"
        lines={[
          line(1, "ARTIST", "Aki", { taxAmount: 136n, taxRateBps: 1000 }),
          line(2, "ARTIST", "Aki", { payoutAmount: 450n }),
          line(3, "WRITER", "Ben", { payoutAmount: 1000n }),
        ]}
        locale="en"
        period="2026-08"
        startsAt="2026-07-31T15:00:00Z"
        tenantId="TENANT001"
        timeZone="Asia/Tokyo"
        totals={{ ...totals, tax: 136n, withholding: 287n }}
        withholdingRateBps={1021}
      />
    );

    expect(screen.getByText("Tax in payouts")).toBeDefined();
    expect(screen.getByText("¥287")).toBeDefined();

    // The Authors' payouts come before the lines.
    const [subtotalTable, lineTable] = screen.getAllByRole("table");

    if (!(subtotalTable && lineTable)) {
      throw new Error("Expected a table of payouts and a table of lines.");
    }

    const taxed = within(lineTable)
      .getAllByRole("row")
      .find((row) => row.textContent?.includes("10%"));

    expect(taxed?.textContent).toContain("¥136");
    expect(
      within(lineTable).getByRole("columnheader", {
        name: "Tax rate",
      })
    ).toBeDefined();

    expect(screen.getByText("Payouts by author")).toBeDefined();
    expect(
      screen.getByText(
        /Withholding is 10.21% of each payout less the tax it includes, rounded down\./u
      )
    ).toBeDefined();

    const ben = within(subtotalTable).getByRole("rowheader", {
      name: "Ben",
    }).parentElement;

    expect(ben?.textContent).toBe("Ben¥1,000—¥102");
  });
});
