import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  endSessionOnce,
  expectSignInRedirect,
} from "#lib/auth-session.testing";

const TENANT_ID = "0194f3c0-0000-7000-8000-000000000001";

const {
  mockAssertSameOrigin,
  mockGetAccessToken,
  mockModerateComment,
  mockRefresh,
  mockResolveCommentReport,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockGetAccessToken: vi.fn(() => Promise.resolve("session-token")),
  mockModerateComment: vi.fn(),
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
  moderateComment: mockModerateComment,
  resolveCommentReport: mockResolveCommentReport,
}));

const commentId = "018f0e6a-7000-7000-8000-000000000001";
const reportId = "018f0e6a-7100-7000-8000-000000000001";

const moderationFormData = (fields: Record<string, string> = {}): FormData => {
  const data = new FormData();
  data.set("tenant_id", TENANT_ID);
  data.set("comment_id", commentId);

  for (const [name, value] of Object.entries(fields)) {
    data.set(name, value);
  }

  return data;
};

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

describe("the moderation Actions", () => {
  it.each([
    ["approveCommentAction", "approve", "The comment was published."],
    ["hideCommentAction", "hide", "The comment was removed."],
    ["restoreCommentAction", "restore", "The comment was restored."],
  ] as const)(
    "%s sends the %s decision and re-renders the route",
    async (name, action, message) => {
      mockModerateComment.mockResolvedValueOnce({ ok: true });
      const actions = await import("./actions");

      const result = await actions[name](null, moderationFormData());

      expect(result).toEqual({ message, ok: true });
      expect(mockModerateComment).toHaveBeenCalledWith(
        { action, commentId, reason: "", tenantId: TENANT_ID },
        "en"
      );
      expect(mockRefresh).toHaveBeenCalledTimes(1);
    }
  );

  it("passes the reason a moderator wrote along with the decision", async () => {
    mockModerateComment.mockResolvedValueOnce({ ok: true });
    const { hideCommentAction } = await import("./actions");

    await hideCommentAction(
      null,
      moderationFormData({ reason: "  Spoils the ending.  " })
    );

    expect(mockModerateComment).toHaveBeenCalledWith(
      {
        commentId,
        action: "hide",
        reason: "Spoils the ending.",
        tenantId: TENANT_ID,
      },
      "en"
    );
  });

  it("refuses a submission that names no comment before anything is sent", async () => {
    const { approveCommentAction } = await import("./actions");

    const result = await approveCommentAction(
      null,
      moderationFormData({ comment_id: "" })
    );

    expect(result).toEqual({
      message:
        "Could not tell which comment this applies to. Reload the list and try again.",
      ok: false,
    });
    expect(mockModerateComment).not.toHaveBeenCalled();
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it.each(["hideCommentAction", "purgeCommentAction"] as const)(
    "%s refuses a reason over the limit in the catalog's words",
    async (name) => {
      const actions = await import("./actions");

      const result = await actions[name](
        null,
        moderationFormData({ reason: "x".repeat(1001) })
      );

      expect(result).toEqual({
        message: "Keep the reason to 1,000 characters or fewer.",
        ok: false,
      });
      expect(mockModerateComment).not.toHaveBeenCalled();
    }
  );

  it("passes on what the API refused and re-renders nothing", async () => {
    mockModerateComment.mockResolvedValueOnce({
      message: "The request was refused.",
      moved: false,
      ok: false,
    });
    const { restoreCommentAction } = await import("./actions");

    const result = await restoreCommentAction(null, moderationFormData());

    expect(result).toEqual({
      message: "The request was refused.",
      moved: false,
      ok: false,
    });
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it.each([
    "approveCommentAction",
    "hideCommentAction",
    "restoreCommentAction",
  ] as const)(
    "%s re-renders the route when another moderator moved the comment first",
    async (name) => {
      mockModerateComment.mockResolvedValueOnce({
        message:
          "Another moderator already handled this comment. The list now shows its current state.",
        moved: true,
        ok: false,
      });
      const actions = await import("./actions");

      const result = await actions[name](null, moderationFormData());

      expect(result).toEqual({
        message:
          "Another moderator already handled this comment. The list now shows its current state.",
        moved: true,
        ok: false,
      });
      expect(mockRefresh).toHaveBeenCalledTimes(1);
    }
  );
});

describe("purgeCommentAction", () => {
  it("purges the comment with the reason it was given", async () => {
    mockModerateComment.mockResolvedValueOnce({ ok: true });
    const { purgeCommentAction } = await import("./actions");

    const result = await purgeCommentAction(
      null,
      moderationFormData({ reason: "Personal information." })
    );

    expect(result).toEqual({ message: "The comment was purged.", ok: true });
    expect(mockModerateComment).toHaveBeenCalledWith(
      {
        commentId,
        action: "purge",
        reason: "Personal information.",
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it("re-renders the route when the comment was purged by someone else first", async () => {
    mockModerateComment.mockResolvedValueOnce({
      message: "The comment was not found.",
      moved: true,
      ok: false,
    });
    const { purgeCommentAction } = await import("./actions");

    const result = await purgeCommentAction(
      null,
      moderationFormData({ reason: "Personal information." })
    );

    expect(result).toEqual({
      message: "The comment was not found.",
      moved: true,
      ok: false,
    });
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["no reason", {}],
    ["a reason of only spaces", { reason: "   " }],
  ])(
    "asks why the comment is being purged when given %s",
    async (_label, fields) => {
      const { purgeCommentAction } = await import("./actions");

      const result = await purgeCommentAction(null, moderationFormData(fields));

      expect(result).toEqual({
        message:
          "Write why the comment is being purged. It is the only record left once the row is gone.",
        ok: false,
      });
      expect(mockModerateComment).not.toHaveBeenCalled();
      expect(mockRefresh).not.toHaveBeenCalled();
    }
  );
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
  const moderations = [
    "approveCommentAction",
    "hideCommentAction",
    "restoreCommentAction",
    "purgeCommentAction",
  ] as const;

  it.each(moderations)(
    "%s is refused for a request from another origin",
    async (name) => {
      mockAssertSameOrigin.mockRejectedValueOnce(
        new Error("cross-origin request")
      );
      const actions = await import("./actions");

      await expect(
        actions[name](null, moderationFormData({ reason: "Spam." }))
      ).rejects.toThrow("cross-origin request");

      expect(mockModerateComment).not.toHaveBeenCalled();
      expect(mockRefresh).not.toHaveBeenCalled();
    }
  );

  it.each(moderations)(
    "%s goes to sign-in for a request without a session",
    async (name) => {
      await endSessionOnce(mockGetAccessToken);
      const actions = await import("./actions");

      await expectSignInRedirect(
        actions[name](null, moderationFormData({ reason: "Spam." }))
      );

      expect(mockModerateComment).not.toHaveBeenCalled();
      expect(mockRefresh).not.toHaveBeenCalled();
    }
  );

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
