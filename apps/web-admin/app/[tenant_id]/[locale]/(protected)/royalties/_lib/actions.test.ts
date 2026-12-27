import { Code, ConnectError } from "@publira/api-client/errors";
import type * as NextNavigationModule from "next/navigation";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  endSessionOnce,
  expectSignInRedirect,
} from "#lib/auth-session.testing";

const TENANT_ID = "0194f3c0-0000-7000-8000-000000000001";

const {
  mockAssertSameOrigin,
  mockClose,
  mockGetAccessToken,
  mockPreview,
  mockRedirect,
  mockRefresh,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockClose: vi.fn(),
  mockGetAccessToken: vi.fn(() => Promise.resolve("session-token")),
  mockPreview: vi.fn(),
  mockRedirect: vi.fn(),
  mockRefresh: vi.fn(),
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

vi.mock("#lib/royalties", () => ({
  closeRoyaltyStatement: mockClose,
  previewRoyaltyStatement: mockPreview,
}));

vi.mock("next/cache", () => ({ refresh: mockRefresh }));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

const formData = (fields: Record<string, string>): FormData => {
  const data = new FormData();
  data.set("tenant_id", TENANT_ID);
  data.set("period", "2026-08");

  for (const [name, value] of Object.entries(fields)) {
    data.set(name, value);
  }

  return data;
};

/** A preview of August 2026 that pays `payout` to the authors. */
const previewPaying = (payout: bigint) => ({
  creatorSubtotals: [],
  currency: "JPY",
  endsAt: "2026-08-31T15:00:00Z",
  lines: [],
  ok: true,
  period: "2026-08",
  startsAt: "2026-07-31T15:00:00Z",
  timeZone: "Asia/Tokyo",
  totals: {
    adjustment: 0n,
    gross: payout * 2n,
    refunded: 0n,
    tax: null,
    withholding: null,
    payout,
  },
  withholdingRateBps: null,
});

/** Lets the next redirect end the Action by throwing, as the real one does. */
const redirectForRealOnce = async (): Promise<void> => {
  const navigation =
    await vi.importActual<typeof NextNavigationModule>("next/navigation");

  mockRedirect.mockImplementationOnce(navigation.redirect);
};

// Evaluating the Actions' module graph for the first time takes far longer than
// any test's own work, so it is paid here rather than inside one test's timeout.
beforeAll(async () => {
  await import("./actions");
});

describe("closeRoyaltyStatementAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("closes the month when its payout is still the one confirmed", async () => {
    mockPreview.mockResolvedValueOnce(previewPaying(2500n));
    mockClose.mockResolvedValueOnce({ ok: true, statement: {} });
    const { closeRoyaltyStatementAction } = await import("./actions");

    await closeRoyaltyStatementAction(null, formData({ payout: "2500" }));

    expect(mockPreview).toHaveBeenCalledWith(TENANT_ID, "en", "2026-08");
    expect(mockClose).toHaveBeenCalledWith(
      { period: "2026-08", tenantId: TENANT_ID },
      "en"
    );
    expect(mockRedirect).toHaveBeenCalledWith(
      "/royalties/statements/2026-08?closed=1"
    );
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it("sends a write without a session to sign-in", async () => {
    await endSessionOnce(mockGetAccessToken, mockRedirect);
    const { closeRoyaltyStatementAction } = await import("./actions");

    await expectSignInRedirect(
      closeRoyaltyStatementAction(null, formData({ payout: "2500" }))
    );
    expect(mockPreview).not.toHaveBeenCalled();
    expect(mockClose).not.toHaveBeenCalled();
  });

  it("sends an operator whose session the read of the month rejects to sign-in", async () => {
    mockPreview.mockResolvedValueOnce({
      message: "Your session is no longer valid. Please sign in again.",
      notOpen: false,
      ok: false,
      requiresSignIn: true,
    });
    await redirectForRealOnce();
    const { closeRoyaltyStatementAction } = await import("./actions");

    await expectSignInRedirect(
      closeRoyaltyStatementAction(null, formData({ payout: "2500" }))
    );
    expect(mockClose).not.toHaveBeenCalled();
  });

  it("sends an operator whose session the close rejects to sign-in", async () => {
    mockPreview.mockResolvedValueOnce(previewPaying(2500n));
    mockClose.mockRejectedValueOnce(
      new ConnectError("session revoked", Code.Unauthenticated)
    );
    await redirectForRealOnce();
    const { closeRoyaltyStatementAction } = await import("./actions");

    await expectSignInRedirect(
      closeRoyaltyStatementAction(null, formData({ payout: "2500" }))
    );
    expect(mockClose).toHaveBeenCalledTimes(1);
  });

  it("leaves the month open and shows it again when its payout moved", async () => {
    mockPreview.mockResolvedValueOnce(previewPaying(2200n));
    const { closeRoyaltyStatementAction } = await import("./actions");

    const result = await closeRoyaltyStatementAction(
      null,
      formData({ payout: "2500" })
    );

    expect(result).toEqual({
      message:
        "The figures changed after the confirmation was shown, so the month was not closed. Check the figures as they are now and close it again.",
      ok: false,
    });
    expect(mockClose).not.toHaveBeenCalled();
    expect(mockRefresh).toHaveBeenCalledTimes(1);
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("compares a payout beyond the range a number holds exactly", async () => {
    mockPreview.mockResolvedValueOnce(previewPaying(9_007_199_254_740_993n));
    const { closeRoyaltyStatementAction } = await import("./actions");

    const result = await closeRoyaltyStatementAction(
      null,
      formData({ payout: "9007199254740992" })
    );

    expect(result?.ok).toBe(false);
    expect(mockClose).not.toHaveBeenCalled();
  });

  it("refuses a form that does not state the confirmed payout", async () => {
    const { closeRoyaltyStatementAction } = await import("./actions");

    const result = await closeRoyaltyStatementAction(null, formData({}));

    expect(result).toEqual({
      message: "Could not close the month. Please try again later.",
      ok: false,
    });
    expect(mockPreview).not.toHaveBeenCalled();
    expect(mockClose).not.toHaveBeenCalled();
  });

  it.each(["", "2026-13", "2026-8", "2026-08-01"])(
    "refuses a form that names %j as the month",
    async (period) => {
      const { closeRoyaltyStatementAction } = await import("./actions");

      const result = await closeRoyaltyStatementAction(
        null,
        formData({ payout: "2500", period })
      );

      expect(result).toEqual({
        message: "Could not close the month. Please try again later.",
        ok: false,
      });
      expect(mockPreview).not.toHaveBeenCalled();
      expect(mockClose).not.toHaveBeenCalled();
    }
  );

  it("does not close a month it could not read again", async () => {
    mockPreview.mockResolvedValueOnce({
      message: "Could not load royalties. Please try again later.",
      notOpen: false,
      ok: false,
      requiresSignIn: false,
    });
    const { closeRoyaltyStatementAction } = await import("./actions");

    const result = await closeRoyaltyStatementAction(
      null,
      formData({ payout: "2500" })
    );

    expect(result).toEqual({
      message: "Could not load royalties. Please try again later.",
      ok: false,
    });
    expect(mockClose).not.toHaveBeenCalled();
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it("shows the page again when the month was closed meanwhile", async () => {
    mockPreview.mockResolvedValueOnce({
      message: "This month cannot be previewed.",
      notOpen: true,
      ok: false,
      requiresSignIn: false,
    });
    const { closeRoyaltyStatementAction } = await import("./actions");

    const result = await closeRoyaltyStatementAction(
      null,
      formData({ payout: "2500" })
    );

    expect(result?.ok).toBe(false);
    expect(mockClose).not.toHaveBeenCalled();
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it("passes the API's refusal of the close through", async () => {
    mockPreview.mockResolvedValueOnce(previewPaying(2500n));
    mockClose.mockResolvedValueOnce({
      message: "This month is already closed.",
      ok: false,
    });
    const { closeRoyaltyStatementAction } = await import("./actions");

    const result = await closeRoyaltyStatementAction(
      null,
      formData({ payout: "2500" })
    );

    expect(result).toEqual({
      message: "This month is already closed.",
      ok: false,
    });
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});

describe("a request from another origin", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockAssertSameOrigin.mockRejectedValue(new Error("cross-origin request"));
  });

  it("refuses closeRoyaltyStatementAction before the month is read or closed", async () => {
    mockPreview.mockResolvedValue(previewPaying(2500n));
    const { closeRoyaltyStatementAction } = await import("./actions");

    await expect(
      closeRoyaltyStatementAction(null, formData({ payout: "2500" }))
    ).rejects.toThrow("cross-origin request");

    expect(mockPreview).not.toHaveBeenCalled();
    expect(mockClose).not.toHaveBeenCalled();
    expect(mockRefresh).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});
