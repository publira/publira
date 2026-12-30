// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { MyCreatorStatementLineItem } from "#lib/creator-pages";

import { StatementLines } from "./statement-lines";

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

const TIP_LABEL = "Tip";
const SUBSCRIPTION_LABEL = "Subscription share";
const ADJUSTMENT_LABEL = "Refund adjustment for November 2025";

const line = (
  overrides: Partial<MyCreatorStatementLineItem>
): MyCreatorStatementLineItem => ({
  adjustedPeriod: "",
  episodePublicId: "EPISODE00001",
  episodeTitle: "The Harbor",
  grossAmount: 300n,
  lineNumber: 1,
  payoutAmount: 150n,
  refundedAmount: 0n,
  roleName: "Artist",
  saleCount: 2,
  seriesPublicId: "SERIES000001",
  seriesTitle: "Night Ferry",
  shareBps: 5000,
  source: "sale",
  ...overrides,
});

/** The body row at `index`, the header row being the table's first. */
const rowOf = (index: number) => screen.getAllByRole("row")[index + 1];

const renderLines = (lines: MyCreatorStatementLineItem[]) =>
  render(<StatementLines currency="JPY" lines={lines} locale="en" />);

afterEach(cleanup);

describe("StatementLines", () => {
  it("labels a line of tips as a tip, and a line of sales as nothing", () => {
    renderLines([
      line({ lineNumber: 1 }),
      line({ lineNumber: 2, source: "tip" }),
    ]);

    expect(within(rowOf(0)).queryByText(TIP_LABEL)).toBeNull();
    expect(within(rowOf(1)).getByText(TIP_LABEL)).toBeTruthy();
    expect(within(rowOf(1)).queryByText(SUBSCRIPTION_LABEL)).toBeNull();
  });

  it("labels an adjustment of a line of tips as a tip beside the month it adjusts", () => {
    renderLines([
      line({
        adjustedPeriod: "2025-11",
        grossAmount: -100n,
        payoutAmount: -50n,
        refundedAmount: -100n,
        saleCount: -1,
        source: "tip",
      }),
    ]);

    expect(within(rowOf(0)).getByText(TIP_LABEL)).toBeTruthy();
    expect(within(rowOf(0)).getByText(ADJUSTMENT_LABEL)).toBeTruthy();
  });

  it("keeps a subscription line's own label", () => {
    renderLines([line({ source: "subscription" })]);

    expect(within(rowOf(0)).getByText(SUBSCRIPTION_LABEL)).toBeTruthy();
    expect(within(rowOf(0)).queryByText(TIP_LABEL)).toBeNull();
  });
});
