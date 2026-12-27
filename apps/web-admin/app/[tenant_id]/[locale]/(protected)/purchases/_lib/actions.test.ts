import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  endSessionOnce,
  expectSignInRedirect,
} from "#lib/auth-session.testing";

const TENANT_ID = "0194f3c0-0000-7000-8000-000000000001";

const {
  mockAssertSameOrigin,
  mockGetAccessToken,
  mockRefundPurchase,
  mockRefundPurchaseInPart,
  mockUpdateTag,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockRefundPurchase: vi.fn(),
  mockRefundPurchaseInPart: vi.fn(),
  mockUpdateTag: vi.fn(),
}));

vi.mock("next/headers", async () => {
  const { requestWithoutSession } = await import("#lib/auth-session.testing");

  return requestWithoutSession;
});

vi.mock("#lib/locale", () => ({
  getAdminLocale: () => Promise.resolve("en"),
}));

vi.mock("next/cache", () => ({
  updateTag: mockUpdateTag,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("#lib/purchase", () => ({
  purchasesCacheTag: (tenantId: string) => `tenant:${tenantId}:purchases`,
  refundPurchase: mockRefundPurchase,
  refundPurchaseInPart: mockRefundPurchaseInPart,
}));

const PURCHASE_ID = "018f0e6a-5000-7000-8000-000000000001";

const refundFormData = (reason: string): FormData => {
  const formData = new FormData();
  formData.set("tenant_id", TENANT_ID);
  formData.set("purchase_id", PURCHASE_ID);
  formData.set("reason", reason);

  return formData;
};

/**
 * The form of a purchase a refund in part is possible on, whose drawer was
 * rendered with 500 yen left to refund.
 */
const amountFormData = (amount: string, currency = "JPY"): FormData => {
  const formData = refundFormData("Half of the pages would not load.");
  formData.set("amount", amount);
  formData.set("currency", currency);

  return formData;
};

// Evaluating the Actions' module graph for the first time takes far longer than
// any test's own work, so it is paid here rather than inside one test's timeout.
beforeAll(async () => {
  await import("./actions");
});

describe("refundPurchaseAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("refunds with the trimmed reason and clears the purchases' tag", async () => {
    mockRefundPurchase.mockResolvedValue({ ok: true, purchase: {} });

    const { refundPurchaseAction } = await import("./actions");

    const state = await refundPurchaseAction(
      null,
      refundFormData("  Bought twice by mistake.  ")
    );

    expect(mockAssertSameOrigin).toHaveBeenCalledOnce();
    expect(mockRefundPurchase).toHaveBeenCalledWith(
      {
        purchaseId: PURCHASE_ID,
        reason: "Bought twice by mistake.",
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${TENANT_ID}:purchases`);
    expect(state).toEqual({
      message: "The refund was requested.",
      ok: true,
    });
  });

  it("sends a write without a session to sign-in", async () => {
    await endSessionOnce(mockGetAccessToken);
    const { refundPurchaseAction } = await import("./actions");

    await expectSignInRedirect(
      refundPurchaseAction(null, refundFormData("Bought twice by mistake."))
    );
    expect(mockRefundPurchase).not.toHaveBeenCalled();
  });

  it("refuses a blank reason without asking the API", async () => {
    const { refundPurchaseAction } = await import("./actions");
    const state = await refundPurchaseAction(null, refundFormData("   "));

    expect(mockRefundPurchase).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(state).toEqual({
      fieldErrors: { reason: "Enter the reason for the refund." },
      message: "Enter the reason for the refund.",
      ok: false,
    });
  });

  it("refuses a reason longer than the API records", async () => {
    const { refundPurchaseAction } = await import("./actions");

    const state = await refundPurchaseAction(
      null,
      refundFormData("x".repeat(1001))
    );

    expect(mockRefundPurchase).not.toHaveBeenCalled();
    expect(state).toEqual({
      fieldErrors: { reason: "Keep the reason to 1,000 characters or fewer." },
      message: "Keep the reason to 1,000 characters or fewer.",
      ok: false,
    });
  });

  it("passes on what the API refused and leaves the cache alone", async () => {
    mockRefundPurchase.mockResolvedValue({
      message: "This purchase cannot be refunded.",
      ok: false,
    });

    const { refundPurchaseAction } = await import("./actions");

    const state = await refundPurchaseAction(
      null,
      refundFormData("Bought twice by mistake.")
    );

    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(state).toEqual({
      message: "This purchase cannot be refunded.",
      ok: false,
    });
  });

  it("refunds an amount below what is left in part", async () => {
    mockRefundPurchaseInPart.mockResolvedValue({ ok: true, purchase: {} });

    const { refundPurchaseAction } = await import("./actions");
    const state = await refundPurchaseAction(null, amountFormData("200"));

    expect(mockRefundPurchaseInPart).toHaveBeenCalledWith(
      {
        amount: 200n,
        purchaseId: PURCHASE_ID,
        reason: "Half of the pages would not load.",
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockRefundPurchase).not.toHaveBeenCalled();
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${TENANT_ID}:purchases`);
    expect(state).toEqual({
      message: "A refund of ¥200 was requested.",
      ok: true,
    });
  });

  it("asks for the amount entered when it is all the drawer showed as left, and leaves the rest to the API", async () => {
    mockRefundPurchaseInPart.mockResolvedValue({ ok: true, purchase: {} });

    const { refundPurchaseAction } = await import("./actions");
    const state = await refundPurchaseAction(null, amountFormData("500"));

    expect(mockRefundPurchaseInPart).toHaveBeenCalledWith(
      {
        amount: 500n,
        purchaseId: PURCHASE_ID,
        reason: "Half of the pages would not load.",
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockRefundPurchase).not.toHaveBeenCalled();
    expect(state).toEqual({
      message: "A refund of ¥500 was requested.",
      ok: true,
    });
  });

  it("passes on the API refusing an amount above what is left now", async () => {
    mockRefundPurchaseInPart.mockResolvedValue({
      message:
        "The amount is more than is left to refund now. Open the purchase again to see what is left.",
      ok: false,
    });

    const { refundPurchaseAction } = await import("./actions");
    const state = await refundPurchaseAction(null, amountFormData("500"));

    expect(mockRefundPurchase).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(state).toEqual({
      message:
        "The amount is more than is left to refund now. Open the purchase again to see what is left.",
      ok: false,
    });
  });

  it("reads an amount in the currency's minor unit", async () => {
    mockRefundPurchaseInPart.mockResolvedValue({ ok: true, purchase: {} });

    const { refundPurchaseAction } = await import("./actions");
    await refundPurchaseAction(null, amountFormData("1.99", "USD"));

    expect(mockRefundPurchaseInPart).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 199n }),
      "en"
    );
  });

  it.each([
    ["nothing", ""],
    ["zero", "0"],
    ["more than the API carries", "9223372036854775808"],
    ["a fraction of a yen", "1.5"],
    ["a negative amount", "-1"],
  ])("refuses %s without asking the API", async (_label, amount) => {
    const { refundPurchaseAction } = await import("./actions");
    const state = await refundPurchaseAction(null, amountFormData(amount));

    expect(mockRefundPurchase).not.toHaveBeenCalled();
    expect(mockRefundPurchaseInPart).not.toHaveBeenCalled();
    expect(state).toEqual({
      fieldErrors: {
        amount:
          "Enter an amount above zero and no more than what is left to refund.",
      },
      message:
        "Enter an amount above zero and no more than what is left to refund.",
      ok: false,
    });
  });
});

describe("a request from another origin", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
    mockAssertSameOrigin.mockRejectedValue(new Error("cross-origin request"));
  });

  it.each([
    ["a refund in full", () => refundFormData("Bought twice by mistake.")],
    ["a refund in part", () => amountFormData("250")],
  ])(
    "refuses refundPurchaseAction for %s before anything is sent",
    async (_label, formData) => {
      const { refundPurchaseAction } = await import("./actions");

      await expect(refundPurchaseAction(null, formData())).rejects.toThrow(
        "cross-origin request"
      );

      expect(mockRefundPurchase).not.toHaveBeenCalled();
      expect(mockRefundPurchaseInPart).not.toHaveBeenCalled();
      expect(mockUpdateTag).not.toHaveBeenCalled();
    }
  );
});
