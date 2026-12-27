import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  endSessionOnce,
  expectSignInRedirect,
} from "#lib/auth-session.testing";

const TENANT_ID = "0194f3c0-0000-7000-8000-000000000001";

const {
  mockAssertSameOrigin,
  mockGetAccessToken,
  mockRefresh,
  mockResolveCommentReport,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockGetAccessToken: vi.fn(() => Promise.resolve("session-token")),
  mockRefresh: vi.fn(),
  mockResolveCommentReport: vi.fn(),
}));

vi.mock("next/headers", async () => {
  const { requestWithoutSession } = await import("#lib/auth-session.testing");

  return requestWithoutSession;
});

vi.mock("next/cache", () => ({ refresh: mockRefresh }));

vi.mock("#lib/locale", () => ({
  getAdminLocale: () => Promise.resolve("en"),
}));

vi.mock("#lib/messages", async () => {
  const { bindMessages } = await import("@publira/i18n");
  const { sharedCatalog } = await import("@publira/i18n/catalog");

  return {
    getMessagesFor: () =>
      Promise.resolve(bindMessages(sharedCatalog("en"), "en")),
  };
});

vi.mock("#lib/session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/comment", () => ({
  resolveCommentReport: mockResolveCommentReport,
}));

const reportId = "018f0e6a-7100-7000-8000-000000000001";

const reportFormData = (fields: Record<string, string> = {}): FormData => {
  const data = new FormData();
  data.set("tenant_id", TENANT_ID);
  data.set("report_id", reportId);
  data.set("resolution", "resolved");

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

beforeEach(() => {
  vi.clearAllMocks();
});

describe("resolveCommentReportAction", () => {
  it.each([
    ["resolved", "The report was upheld."],
    ["rejected", "The report was dismissed."],
  ])(
    "sends the %s decision and re-renders the route",
    async (resolution, message) => {
      mockResolveCommentReport.mockResolvedValueOnce({ ok: true });
      const { resolveCommentReportAction } = await import("./actions");

      const result = await resolveCommentReportAction(
        null,
        reportFormData({ reason: "Checked.", resolution })
      );

      expect(result).toEqual({ message, ok: true });
      expect(mockResolveCommentReport).toHaveBeenCalledWith(
        { reportId, resolution, reason: "Checked.", tenantId: TENANT_ID },
        "en"
      );
      expect(mockRefresh).toHaveBeenCalledTimes(1);
    }
  );

  it.each([
    ["names no report", { report_id: "" }],
    ["names a report by something other than its id", { report_id: "R1" }],
    ["names a decision the API does not know", { resolution: "ignored" }],
  ])(
    "refuses a submission that %s before anything is sent",
    async (_label, fields) => {
      const { resolveCommentReportAction } = await import("./actions");

      const result = await resolveCommentReportAction(
        null,
        reportFormData(fields)
      );

      expect(result).toMatchObject({ ok: false });
      expect(mockResolveCommentReport).not.toHaveBeenCalled();
      expect(mockRefresh).not.toHaveBeenCalled();
    }
  );

  it("passes on what the API refused and re-renders nothing", async () => {
    mockResolveCommentReport.mockResolvedValueOnce({
      message: "The request was refused.",
      moved: false,
      ok: false,
    });
    const { resolveCommentReportAction } = await import("./actions");

    const result = await resolveCommentReportAction(null, reportFormData());

    expect(result).toEqual({
      message: "The request was refused.",
      moved: false,
      ok: false,
    });
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it("re-renders the route when another moderator decided the report first", async () => {
    mockResolveCommentReport.mockResolvedValueOnce({
      message:
        "Another moderator already decided this report. The queue now shows its current state.",
      moved: true,
      ok: false,
    });
    const { resolveCommentReportAction } = await import("./actions");

    const result = await resolveCommentReportAction(null, reportFormData());

    expect(result).toEqual({
      message:
        "Another moderator already decided this report. The queue now shows its current state.",
      moved: true,
      ok: false,
    });
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });
});

describe("a write the request may not make", () => {
  it("resolveCommentReportAction is refused for a request from another origin", async () => {
    mockAssertSameOrigin.mockRejectedValueOnce(
      new Error("cross-origin request")
    );
    const { resolveCommentReportAction } = await import("./actions");

    await expect(
      resolveCommentReportAction(null, reportFormData())
    ).rejects.toThrow("cross-origin request");

    expect(mockResolveCommentReport).not.toHaveBeenCalled();
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it("resolveCommentReportAction goes to sign-in for a request without a session", async () => {
    await endSessionOnce(mockGetAccessToken);
    const { resolveCommentReportAction } = await import("./actions");

    await expectSignInRedirect(
      resolveCommentReportAction(null, reportFormData())
    );

    expect(mockResolveCommentReport).not.toHaveBeenCalled();
    expect(mockRefresh).not.toHaveBeenCalled();
  });
});
