// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { MISSING_VALUE } from "@publira/utils";
import { cleanup, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type {
  PaymentReconciliationFindingItem,
  PaymentReconciliationItem,
} from "#lib/payment-reconciliation";
import { renderServerComponent } from "#lib/render-server-component";

import { ReconciliationFindings } from "./reconciliation-findings";

const { listFindings } = vi.hoisted(() => ({ listFindings: vi.fn() }));

vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

vi.mock("#lib/get-messages", () => ({
  getMessages: () => Promise.resolve(bindMessages(sharedCatalog("en"), "en")),
}));

vi.mock("#lib/auth-session", () => ({
  redirectToLoginIfSessionRejected: vi.fn(),
}));

vi.mock("#lib/payment-reconciliation", () => ({
  PAYMENT_RECONCILIATION_FINDING_KINDS: [],
  PAYMENT_RECONCILIATION_MODES: [],
  isReconciliationUnfinished: () => false,
  listPaymentReconciliationFindings: listFindings,
}));

const run: PaymentReconciliationItem = {
  endDate: "2026-03-31",
  failure: "",
  findingCount: 2n,
  finishedAt: "2026-04-01T00:01:00Z",
  id: "018f0e6a-7000-7000-8000-000000000001",
  matchedCount: 1n,
  provider: "stripe",
  purchaseCount: 1n,
  recordCount: 2n,
  startDate: "2026-03-01",
  startedAt: "2026-04-01T00:00:00Z",
  status: "succeeded",
  store: "",
};

const finding: PaymentReconciliationFindingItem = {
  id: "018f0e6a-7000-7000-8000-000000000002",
  kind: "amount_mismatch",
  occurredAt: "2026-03-01T12:00:00Z",
  providerPaymentId: "pi_0001",
  purchaseAmount: 500n,
  purchaseCurrency: "JPY",
  purchaseId: "018f0e6a-7000-7000-8000-000000000003",
  purchaseRefundedAmount: 0n,
  recordAmount: 400n,
  recordCurrency: "JPY",
  recordRefundedAmount: 100n,
  test: false,
};

const renderFindings = (findings: PaymentReconciliationFindingItem[]) => {
  listFindings.mockResolvedValue({
    findings,
    nextToken: "",
    ok: true,
    previousToken: "",
  });

  return renderServerComponent(
    <ReconciliationFindings
      locale="en"
      providerNames={new Map([["stripe", "Stripe"]])}
      run={run}
      searchParams={{
        findingsToken: "",
        kind: "",
        mode: "",
        run: run.id,
        token: "",
      }}
      tenantId="TENANT001"
      timeZone="Asia/Tokyo"
    />
  );
};

/** The value written beside `term` in the only line listed. */
const valueBeside = (term: string) =>
  within(screen.getByRole("listitem")).getByText(term).nextElementSibling;

afterEach(() => {
  cleanup();
});

describe("ReconciliationFindings", () => {
  it("sums up the run above its lines", async () => {
    await renderFindings([]);

    expect(screen.getByText("Mar 1, 2026 - Mar 31, 2026")).toBeDefined();
    expect(
      screen.getByText("Payments: 2 · Purchases: 1 · Matched: 1 · Findings: 2")
    ).toBeDefined();
  });

  it("writes what each side came to, with what was refunded of it", async () => {
    await renderFindings([finding]);

    expect(valueBeside("Purchase amount")?.textContent).toBe("¥500");
    expect(valueBeside("Amount at the source")?.textContent).toBe(
      "¥400 (¥100 refunded)"
    );
  });

  it("writes a dash for the side with nothing to say", async () => {
    await renderFindings([
      { ...finding, purchaseAmount: 0n, purchaseCurrency: "", purchaseId: "" },
    ]);

    expect(valueBeside("Purchase amount")?.textContent).toBe(MISSING_VALUE);
  });

  it("names the control that copies the payment ID", async () => {
    await renderFindings([finding]);

    expect(
      screen.getByRole("button", { name: "Copy the payment ID" })
    ).toBeDefined();
  });
});
