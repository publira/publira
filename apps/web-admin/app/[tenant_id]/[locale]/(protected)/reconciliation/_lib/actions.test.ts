import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  endSessionOnce,
  expectSignInRedirect,
} from "#lib/auth-session.testing";

const TENANT_ID = "0194f3c0-0000-7000-8000-000000000001";

const { mockAssertSameOrigin, mockGetAccessToken, mockRedirect, mockStart } =
  vi.hoisted(() => ({
    mockAssertSameOrigin: vi.fn(),
    mockGetAccessToken: vi.fn(),
    mockRedirect: vi.fn((path: string) => {
      throw new Error(`NEXT_REDIRECT ${path}`);
    }),
    mockStart: vi.fn(),
  }));

vi.mock("next/headers", async () => {
  const { requestWithoutSession } = await import("#lib/auth-session.testing");

  return requestWithoutSession;
});

vi.mock("#lib/locale", () => ({
  getAdminLocale: () => Promise.resolve("en"),
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("#lib/payment-reconciliation", () => ({
  startPaymentReconciliation: mockStart,
}));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

const formData = (fields: Record<string, string>): FormData => {
  const data = new FormData();
  data.set("tenant_id", TENANT_ID);

  for (const [name, value] of Object.entries(fields)) {
    data.set(name, value);
  }

  return data;
};

// Evaluating the Actions' module graph for the first time takes far longer than
// any test's own work, so it is paid here rather than inside one test's timeout.
beforeAll(async () => {
  await import("./actions");
});

describe("startPaymentReconciliationAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("starts the period and opens the first page of the list, where its runs are", async () => {
    mockStart.mockResolvedValueOnce({
      ok: true,
      reconciliations: [{ id: "run-1" }, { id: "run-2" }],
    });
    const { startPaymentReconciliationAction } = await import("./actions");

    await expect(
      startPaymentReconciliationAction(
        null,
        formData({ end_date: "2026-10-31", start_date: "2026-10-01" })
      )
    ).rejects.toThrow("NEXT_REDIRECT /reconciliation?started=1");

    expect(mockAssertSameOrigin).toHaveBeenCalled();
    expect(mockStart).toHaveBeenCalledWith(
      { endDate: "2026-10-31", startDate: "2026-10-01", tenantId: TENANT_ID },
      "en"
    );
  });

  it("sends a write without a session to sign-in", async () => {
    await endSessionOnce(mockGetAccessToken, mockRedirect);
    const { startPaymentReconciliationAction } = await import("./actions");

    await expectSignInRedirect(
      startPaymentReconciliationAction(
        null,
        formData({ end_date: "2026-10-31", start_date: "2026-10-01" })
      )
    );
    expect(mockStart).not.toHaveBeenCalled();
  });

  it.each([
    [
      "a missing start",
      "start_date",
      { end_date: "2026-10-31", start_date: "" },
      "Choose the first day of the period.",
    ],
    [
      "a day that is not on the calendar",
      "end_date",
      { end_date: "2026-02-30", start_date: "2026-02-01" },
      "Choose the last day of the period.",
    ],
    [
      "a reversed period",
      "end_date",
      { end_date: "2026-09-30", start_date: "2026-10-01" },
      "The start of the period is after its end. Choose a start on or before the end.",
    ],
    [
      "367 days",
      "end_date",
      { end_date: "2026-01-02", start_date: "2025-01-01" },
      "A period covers at most 366 days. Choose a shorter one.",
    ],
  ])(
    "refuses %s without asking the API",
    async (_label, field, fields, message) => {
      const { startPaymentReconciliationAction } = await import("./actions");

      const result = await startPaymentReconciliationAction(
        null,
        formData(fields)
      );

      expect(result).toEqual({
        fieldErrors: { [field]: message },
        message: "Please check the information you entered.",
        ok: false,
      });
      expect(mockStart).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    }
  );

  it("passes the API's refusal through", async () => {
    mockStart.mockResolvedValueOnce({
      message:
        "No payment provider or store is ready to reconcile with. Set one up under Payment methods first.",
      ok: false,
    });
    const { startPaymentReconciliationAction } = await import("./actions");

    const result = await startPaymentReconciliationAction(
      null,
      formData({ end_date: "2026-10-31", start_date: "2026-10-01" })
    );

    expect(result).toEqual({
      message:
        "No payment provider or store is ready to reconcile with. Set one up under Payment methods first.",
      ok: false,
    });
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});

describe("a request from another origin", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
    mockAssertSameOrigin.mockRejectedValue(new Error("cross-origin request"));
  });

  it("refuses startPaymentReconciliationAction before anything is sent", async () => {
    const { startPaymentReconciliationAction } = await import("./actions");

    await expect(
      startPaymentReconciliationAction(
        null,
        formData({ end_date: "2026-10-31", start_date: "2026-10-01" })
      )
    ).rejects.toThrow("cross-origin request");

    expect(mockStart).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});
