import {
  RoyaltyCloseMode,
  RoyaltyLineSource,
} from "@publira/api-client/admin/royalty";
import { Code, ConnectError } from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockApi, mockGetSessionId } = vi.hoisted(() => ({
  mockApi: {
    closeRoyaltyStatement: vi.fn(),
    exportRoyaltyStatement: vi.fn(),
    exportRoyaltyStatementPreview: vi.fn(),
    getRoyaltyConfig: vi.fn(),
    getRoyaltyStatement: vi.fn(),
    listRoyaltyStatements: vi.fn(),
    previewRoyaltyStatement: vi.fn(),
    updateRoyaltyConfig: vi.fn(),
  },
  mockGetSessionId: vi.fn(),
}));

vi.mock("./session", () => ({
  getAccessToken: mockGetSessionId,
}));

vi.mock("@publira/api-client/admin/client", () => ({
  createAdminApiClient: () => ({ royalties: mockApi }),
}));

// Amounts are int64, so the wire value is a `bigint` and the mapper narrows it.
// A line that states no source, as a server before the field answers it, is a
// sale.
const wireLine = {
  creatorName: "Aki",
  creatorPublicId: "CR001",
  episodePublicId: "EP001",
  episodeTitle: "Episode 1",
  grossAmount: 5000n,
  lineNumber: 1,
  payoutAmount: 1500n,
  refundedAmount: 0n,
  roleName: "Artist",
  rolePublicId: "RL001",
  saleCount: 10,
  seriesPublicId: "SR001",
  seriesTitle: "Series A",
  shareBps: 3000,
};

const mappedLine = {
  adjustedPeriod: "",
  creatorName: "Aki",
  creatorPublicId: "CR001",
  episodeTitle: "Episode 1",
  grossAmount: 5000n,
  lineNumber: 1,
  payoutAmount: 1500n,
  refundedAmount: 0n,
  roleName: "Artist",
  saleCount: 10,
  seriesTitle: "Series A",
  shareBps: 3000,
  source: "sale",
  taxAmount: null,
  taxRateBps: null,
};

// An adjustment names the closed month it takes refunds back from.
const wireAdjustment = {
  ...wireLine,
  adjustedPeriod: "2026-07",
  grossAmount: -500n,
  lineNumber: 2,
  payoutAmount: -150n,
  saleCount: -1,
};

const mappedAdjustment = {
  ...mappedLine,
  adjustedPeriod: "2026-07",
  grossAmount: -500n,
  lineNumber: 2,
  payoutAmount: -150n,
  saleCount: -1,
};

const wireSubscriptionLine = {
  ...wireLine,
  grossAmount: 490n,
  lineNumber: 3,
  payoutAmount: 147n,
  saleCount: 1,
  source: RoyaltyLineSource.SUBSCRIPTION,
};

const mappedSubscriptionLine = {
  ...mappedLine,
  grossAmount: 490n,
  lineNumber: 3,
  payoutAmount: 147n,
  saleCount: 1,
  source: "subscription",
};

const wireTipLine = {
  ...wireLine,
  grossAmount: 300n,
  lineNumber: 4,
  payoutAmount: 90n,
  saleCount: 1,
  source: RoyaltyLineSource.TIP,
};

const mappedTipLine = {
  ...mappedLine,
  grossAmount: 300n,
  lineNumber: 4,
  payoutAmount: 90n,
  saleCount: 1,
  source: "tip",
};

const wireTotals = {
  adjustment: -500n,
  gross: 5000n,
  payout: 1350n,
  refunded: 0n,
};

describe("royalties", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetSessionId.mockResolvedValue("session-token");
  });

  it("reads an automatic close policy with its day", async () => {
    mockApi.getRoyaltyConfig.mockResolvedValueOnce({
      config: {
        autoCloseDay: 5,
        automaticSince: "2026-08-15T00:00:00Z",
        closeMode: RoyaltyCloseMode.AUTOMATIC,
      },
    });
    const { getRoyaltyClosePolicy } = await import("./royalties");

    expect(await getRoyaltyClosePolicy("TENANT001", "en")).toEqual({
      ok: true,
      policy: {
        autoCloseDay: 5,
        automaticSince: "2026-08-15T00:00:00Z",
        closeMode: "automatic",
      },
    });
  });

  it("reads a tenant that never chose as manual", async () => {
    mockApi.getRoyaltyConfig.mockResolvedValueOnce({
      config: {
        automaticSince: "",
        closeMode: RoyaltyCloseMode.MANUAL,
      },
    });
    const { getRoyaltyClosePolicy } = await import("./royalties");

    expect(await getRoyaltyClosePolicy("TENANT001", "en")).toEqual({
      ok: true,
      policy: { automaticSince: "", closeMode: "manual" },
    });
  });

  it("sends the day only with automatic closing", async () => {
    mockApi.updateRoyaltyConfig.mockResolvedValueOnce({
      config: { automaticSince: "", closeMode: RoyaltyCloseMode.MANUAL },
    });
    const { updateRoyaltyClosePolicy } = await import("./royalties");

    expect(
      await updateRoyaltyClosePolicy(
        { autoCloseDay: 5, closeMode: "manual", tenantId: "TENANT001" },
        "en"
      )
    ).toEqual({
      ok: true,
      policy: { automaticSince: "", closeMode: "manual" },
    });
    expect(mockApi.updateRoyaltyConfig).toHaveBeenCalledWith(
      {
        autoCloseDay: undefined,
        closeMode: RoyaltyCloseMode.MANUAL,
        tenant: { tenantId: "TENANT001" },
      },
      expect.anything()
    );
  });

  it("saves automatic closing and reads back the stored policy", async () => {
    mockApi.updateRoyaltyConfig.mockResolvedValueOnce({
      config: {
        autoCloseDay: 10,
        automaticSince: "2026-09-21T00:00:00Z",
        closeMode: RoyaltyCloseMode.AUTOMATIC,
      },
    });
    const { updateRoyaltyClosePolicy } = await import("./royalties");

    expect(
      await updateRoyaltyClosePolicy(
        { autoCloseDay: 10, closeMode: "automatic", tenantId: "TENANT001" },
        "en"
      )
    ).toEqual({
      ok: true,
      policy: {
        autoCloseDay: 10,
        automaticSince: "2026-09-21T00:00:00Z",
        closeMode: "automatic",
      },
    });
    expect(mockApi.updateRoyaltyConfig).toHaveBeenCalledWith(
      {
        autoCloseDay: 10,
        closeMode: RoyaltyCloseMode.AUTOMATIC,
        tenant: { tenantId: "TENANT001" },
      },
      expect.anything()
    );
  });

  it("maps a preview's bounds, currency, lines and totals", async () => {
    mockApi.previewRoyaltyStatement.mockResolvedValueOnce({
      currency: "USD",
      endsAt: "2026-08-31T15:00:00Z",
      lines: [wireLine, wireAdjustment, wireSubscriptionLine, wireTipLine],
      period: "2026-08",
      startsAt: "2026-07-31T15:00:00Z",
      timeZone: "Asia/Tokyo",
      totals: wireTotals,
    });
    const { previewRoyaltyStatement } = await import("./royalties");

    expect(await previewRoyaltyStatement("TENANT001", "en", "2026-08")).toEqual(
      {
        creatorSubtotals: [],
        currency: "USD",
        endsAt: "2026-08-31T15:00:00Z",
        lines: [
          mappedLine,
          mappedAdjustment,
          mappedSubscriptionLine,
          mappedTipLine,
        ],
        ok: true,
        period: "2026-08",
        startsAt: "2026-07-31T15:00:00Z",
        timeZone: "Asia/Tokyo",
        totals: {
          adjustment: -500n,
          gross: 5000n,
          payout: 1350n,
          refunded: 0n,
          tax: null,
          withholding: null,
        },
        withholdingRateBps: null,
      }
    );
    expect(mockApi.previewRoyaltyStatement).toHaveBeenCalledWith(
      { period: "2026-08", tenant: { tenantId: "TENANT001" } },
      expect.anything()
    );
  });

  it("reads the tax and the withholding a statement states, and each Author's subtotal", async () => {
    mockApi.getRoyaltyStatement.mockResolvedValueOnce({
      creatorSubtotals: [
        {
          creatorName: "Aki",
          creatorPublicId: "CR001",
          payoutAmount: 1500n,
          taxAmount: 136n,
          withholdingAmount: 139n,
        },
        { creatorName: "Ben", creatorPublicId: "", payoutAmount: 0n },
      ],
      lines: [{ ...wireLine, taxAmount: 136n, taxRateBps: 1000 }],
      nextToken: "",
      previousToken: "",
      statement: {
        closedAt: "2026-09-02T01:30:00Z",
        closedByUserName: "Operator",
        closedByUserPublicId: "US001",
        currency: "JPY",
        period: "2026-08",
        timeZone: "Asia/Tokyo",
        totals: { ...wireTotals, tax: 136n, withholding: 139n },
        withholdingRateBps: 1021,
      },
    });
    const { getRoyaltyStatement } = await import("./royalties");

    expect(
      await getRoyaltyStatement("TENANT001", "en", "2026-08")
    ).toMatchObject({
      creatorSubtotals: [
        {
          creatorName: "Aki",
          creatorPublicId: "CR001",
          payoutAmount: 1500n,
          taxAmount: 136n,
          withholdingAmount: 139n,
        },
        {
          creatorName: "Ben",
          creatorPublicId: "",
          payoutAmount: 0n,
          taxAmount: null,
          withholdingAmount: null,
        },
      ],
      lines: [{ ...mappedLine, taxAmount: 136n, taxRateBps: 1000 }],
      statement: {
        totals: { tax: 136n, withholding: 139n },
        withholdingRateBps: 1021,
      },
    });
  });

  it("tells a month that cannot be previewed from a failed read", async () => {
    mockApi.previewRoyaltyStatement.mockRejectedValueOnce(
      new ConnectError("already closed", Code.FailedPrecondition)
    );
    mockApi.previewRoyaltyStatement.mockRejectedValueOnce(
      new ConnectError("down", Code.Unavailable)
    );
    const { previewRoyaltyStatement } = await import("./royalties");

    const closed = await previewRoyaltyStatement("TENANT001", "en", "2026-07");
    const down = await previewRoyaltyStatement("TENANT001", "en", "2026-07");

    expect(closed).toMatchObject({ notOpen: true, ok: false });
    expect(down).toMatchObject({ notOpen: false, ok: false });
  });

  it("reports a statement that is not closed as not found", async () => {
    mockApi.getRoyaltyStatement.mockRejectedValueOnce(
      new ConnectError("royalty statement not found", Code.NotFound)
    );
    const { getRoyaltyStatement } = await import("./royalties");

    expect(
      await getRoyaltyStatement("TENANT001", "en", "2026-09")
    ).toMatchObject({ notFound: true, ok: false });
  });

  it("maps a statement page with its paging tokens", async () => {
    mockApi.getRoyaltyStatement.mockResolvedValueOnce({
      lines: [wireLine],
      nextToken: "next",
      previousToken: "",
      statement: {
        closedAt: "2026-09-02T01:30:00Z",
        closedByUserName: "Operator",
        closedByUserPublicId: "US001",
        currency: "JPY",
        period: "2026-08",
        timeZone: "Asia/Tokyo",
        totals: wireTotals,
      },
    });
    const { getRoyaltyStatement } = await import("./royalties");

    expect(
      await getRoyaltyStatement("TENANT001", "en", "2026-08", {
        limit: 20,
        token: "cursor",
      })
    ).toEqual({
      creatorSubtotals: [],
      lines: [mappedLine],
      nextToken: "next",
      ok: true,
      previousToken: "",
      statement: {
        closedAt: "2026-09-02T01:30:00Z",
        closedByUserName: "Operator",
        currency: "JPY",
        period: "2026-08",
        timeZone: "Asia/Tokyo",
        totals: {
          adjustment: -500n,
          gross: 5000n,
          payout: 1350n,
          refunded: 0n,
          tax: null,
          withholding: null,
        },
        withholdingRateBps: null,
      },
    });
    expect(mockApi.getRoyaltyStatement).toHaveBeenCalledWith(
      {
        limit: 20,
        period: "2026-08",
        tenant: { tenantId: "TENANT001" },
        token: "cursor",
      },
      expect.anything()
    );
  });

  it("closes a month with the operator's session and reads back its statement", async () => {
    mockApi.closeRoyaltyStatement.mockResolvedValueOnce({
      statement: {
        closedAt: "2026-09-02T01:30:00Z",
        closedByUserName: "Operator",
        closedByUserPublicId: "US001",
        currency: "JPY",
        period: "2026-08",
        timeZone: "Asia/Tokyo",
        totals: { ...wireTotals, tax: 136n, withholding: 139n },
        withholdingRateBps: 1021,
      },
    });
    const { closeRoyaltyStatement } = await import("./royalties");

    expect(
      await closeRoyaltyStatement(
        { period: "2026-08", tenantId: "TENANT001" },
        "en"
      )
    ).toEqual({
      ok: true,
      statement: {
        closedAt: "2026-09-02T01:30:00Z",
        closedByUserName: "Operator",
        currency: "JPY",
        period: "2026-08",
        timeZone: "Asia/Tokyo",
        totals: {
          adjustment: -500n,
          gross: 5000n,
          payout: 1350n,
          refunded: 0n,
          tax: 136n,
          withholding: 139n,
        },
        withholdingRateBps: 1021,
      },
    });
    expect(mockApi.closeRoyaltyStatement).toHaveBeenCalledExactlyOnceWith(
      { period: "2026-08", tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("does not ask the API to close a month without a session", async () => {
    mockGetSessionId.mockResolvedValueOnce("");
    const { closeRoyaltyStatement } = await import("./royalties");

    expect(
      await closeRoyaltyStatement(
        { period: "2026-08", tenantId: "TENANT001" },
        "en"
      )
    ).toEqual({
      message: "Your session is no longer valid. Please sign in again.",
      ok: false,
    });
    expect(mockApi.closeRoyaltyStatement).not.toHaveBeenCalled();
  });

  it.each([
    ["a rejected session", Code.Unauthenticated],
    ["a failure it cannot classify", Code.Internal],
  ])("throws %s when it closes a month", async (_failure, code) => {
    const error = new ConnectError("refused", code);
    mockApi.closeRoyaltyStatement.mockRejectedValueOnce(error);
    const { closeRoyaltyStatement } = await import("./royalties");

    await expect(
      closeRoyaltyStatement({ period: "2026-08", tenantId: "TENANT001" }, "en")
    ).rejects.toBe(error);
  });

  it("words a second close of the same month as already closed", async () => {
    mockApi.closeRoyaltyStatement.mockRejectedValueOnce(
      new ConnectError("the month is already closed", Code.AlreadyExists)
    );
    const { closeRoyaltyStatement } = await import("./royalties");

    expect(
      await closeRoyaltyStatement(
        { period: "2026-08", tenantId: "TENANT001" },
        "en"
      )
    ).toEqual({ message: "This month is already closed.", ok: false });
  });

  it("words a close of a running month as not over", async () => {
    mockApi.closeRoyaltyStatement.mockRejectedValueOnce(
      new ConnectError("the month is not over yet", Code.FailedPrecondition)
    );
    const { closeRoyaltyStatement } = await import("./royalties");

    expect(
      await closeRoyaltyStatement(
        { period: "2026-09", tenantId: "TENANT001" },
        "en"
      )
    ).toEqual({
      message: "This month is not over yet, so it cannot be closed.",
      ok: false,
    });
  });

  it("exports a closed month with the operator's session", async () => {
    const csv = new TextEncoder().encode("period,creator_id\r\n");
    mockApi.exportRoyaltyStatement.mockResolvedValueOnce({ csv });
    const { exportRoyaltyStatement } = await import("./royalties");

    const result = await exportRoyaltyStatement("TENANT001", "2026-08");

    expect(result).toEqual({ csv, ok: true });
    expect(mockApi.exportRoyaltyStatement).toHaveBeenCalledWith(
      { period: "2026-08", tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("reports a month that is not closed as missing", async () => {
    mockApi.exportRoyaltyStatement.mockRejectedValueOnce(
      new ConnectError("the month is not closed", Code.FailedPrecondition)
    );
    const { exportRoyaltyStatement } = await import("./royalties");

    expect(await exportRoyaltyStatement("TENANT001", "2026-09")).toEqual({
      ok: false,
      reason: "missing",
    });
  });

  it("reports a rejected session as signed out", async () => {
    mockApi.exportRoyaltyStatement.mockRejectedValueOnce(
      new ConnectError("session expired", Code.Unauthenticated)
    );
    const { exportRoyaltyStatement } = await import("./royalties");

    expect(await exportRoyaltyStatement("TENANT001", "2026-08")).toEqual({
      ok: false,
      reason: "signedOut",
    });
  });

  it("exports an open month with the operator's session", async () => {
    const csv = new TextEncoder().encode("period\r\n2026-09\r\n");
    mockApi.exportRoyaltyStatementPreview.mockResolvedValueOnce({ csv });
    const { exportRoyaltyStatementPreview } = await import("./royalties");

    const result = await exportRoyaltyStatementPreview("TENANT001", "2026-09");

    expect(result).toEqual({ csv, ok: true });
    expect(mockApi.exportRoyaltyStatementPreview).toHaveBeenCalledWith(
      { period: "2026-09", tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(mockApi.exportRoyaltyStatement).not.toHaveBeenCalled();
  });

  it.each([
    [Code.FailedPrecondition, "missing"],
    [Code.PermissionDenied, "missing"],
    [Code.Unauthenticated, "signedOut"],
    [Code.Unimplemented, "unavailable"],
  ])(
    "tells why an open month was not exported from code %s",
    async (code, reason) => {
      mockApi.exportRoyaltyStatementPreview.mockRejectedValueOnce(
        new ConnectError("refused", code)
      );
      const { exportRoyaltyStatementPreview } = await import("./royalties");

      expect(
        await exportRoyaltyStatementPreview("TENANT001", "2026-09")
      ).toEqual({
        ok: false,
        reason,
      });
    }
  );

  it("lets an outage fail the download of an open month", async () => {
    mockApi.exportRoyaltyStatementPreview.mockRejectedValueOnce(
      new ConnectError("down", Code.Unavailable)
    );
    const { exportRoyaltyStatementPreview } = await import("./royalties");

    await expect(
      exportRoyaltyStatementPreview("TENANT001", "2026-09")
    ).rejects.toThrow("down");
  });

  it("exports nothing without a session", async () => {
    mockGetSessionId.mockResolvedValueOnce("");
    const { exportRoyaltyStatement } = await import("./royalties");

    expect(await exportRoyaltyStatement("TENANT001", "2026-08")).toEqual({
      ok: false,
      reason: "signedOut",
    });
    expect(mockApi.exportRoyaltyStatement).not.toHaveBeenCalled();
  });

  it("lets an outage fail the download", async () => {
    mockApi.exportRoyaltyStatement.mockRejectedValueOnce(
      new ConnectError("unavailable", Code.Unavailable)
    );
    const { exportRoyaltyStatement } = await import("./royalties");

    await expect(
      exportRoyaltyStatement("TENANT001", "2026-08")
    ).rejects.toThrow();
  });
});
