import { CommentReportReason } from "@publira/api-client/admin/types";
import { Code, ConnectError } from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";

import type * as CommentModule from "./comment";

const {
  mockApproveComment,
  mockCountPendingComments,
  mockGetAccessToken,
  mockHideComment,
  mockListCommentReports,
  mockListComments,
  mockPurgeComment,
  mockResolveCommentReport,
  mockRestoreComment,
} = vi.hoisted(() => ({
  mockApproveComment: vi.fn(),
  mockCountPendingComments: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockHideComment: vi.fn(),
  mockListCommentReports: vi.fn(),
  mockListComments: vi.fn(),
  mockPurgeComment: vi.fn(),
  mockResolveCommentReport: vi.fn(),
  mockRestoreComment: vi.fn(),
}));

vi.mock("./session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("./api-client", () => ({
  apiClient: {
    comments: {
      approveComment: mockApproveComment,
      countPendingComments: mockCountPendingComments,
      hideComment: mockHideComment,
      listCommentReports: mockListCommentReports,
      listComments: mockListComments,
      purgeComment: mockPurgeComment,
      resolveCommentReport: mockResolveCommentReport,
      restoreComment: mockRestoreComment,
    },
  },
  withSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
}));

const adminComment = {
  authorIconImageVariants: [
    {
      height: 512,
      label: "original",
      url: "/images/users/USER001/icon.png",
      width: 512,
    },
  ],
  authorIsStaff: false,
  authorName: "Reader",
  authorPublicId: "USER001",
  body: "A comment on the first episode.",
  createdAt: "2026-06-01T00:00:00Z",
  episodePublicId: "EPISODE001",
  episodeTitle: "Episode 1",
  hiddenAt: "2026-06-02T00:00:00Z",
  hiddenReason: "staff",
  id: "018f0f80-0002-7000-8000-000000000001",
  openReportCount: 2,
  publicId: "COMMENT0001",
  publishedAt: "2026-06-01T01:00:00Z",
  purgeDueAt: "",
  seriesPublicId: "SERIES001",
  seriesTitle: "Series A",
  status: "hidden",
  withdrawnAt: "",
};

const commentReport = {
  comment: adminComment,
  commentReportReason: CommentReportReason.SPAM,
  createdAt: "2026-06-03T00:00:00Z",
  note: "Nothing to do with the episode.",
  reason: "spam",
  reportId: "018f0f80-0001-7000-8000-000000000001",
  reporterName: "Another Reader",
  reporterPublicId: "USER002",
  resolvedAt: "",
  status: "open",
};

const mappedComment = {
  authorIcon: {
    height: 512,
    url: "/images/users/USER001/icon.png",
    width: 512,
  },
  authorIsStaff: false,
  authorName: "Reader",
  authorPublicId: "USER001",
  body: "A comment on the first episode.",
  createdAt: "2026-06-01T00:00:00Z",
  creator: null,
  episodePublicId: "EPISODE001",
  episodeTitle: "Episode 1",
  hiddenAt: "2026-06-02T00:00:00Z",
  hiddenReason: "staff",
  id: "018f0f80-0002-7000-8000-000000000001",
  openReportCount: 2,
  publishedAt: "2026-06-01T01:00:00Z",
  purgeDueAt: "",
  seriesPublicId: "SERIES001",
  seriesTitle: "Series A",
  status: "hidden",
  withdrawnAt: "",
};

describe("comment lib", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("passes the filters and the cursor through and maps one page of rows", async () => {
    mockListComments.mockResolvedValue({
      comments: [adminComment],
      nextToken: "next-token",
      previousToken: "",
    });

    const { listComments } = await import("./comment");

    const result = await listComments("TENANT001", "en", {
      authorId: " 018f0f90-0001-7000-8000-00000000a0a1 ",
      episodeId: " 018f0f90-0001-7000-8000-0000000e0001 ",
      limit: 10,
      seriesId: " 018f0f90-0001-7000-8000-0000000500a1 ",
      status: "hidden",
      // The screen's own parser has already trimmed the cursor; only the
      // filters an operator typed reach the RPC needing it.
      token: "current-token",
    });

    expect(mockListComments).toHaveBeenCalledWith(
      {
        authorId: "018f0f90-0001-7000-8000-00000000a0a1",
        episodeId: "018f0f90-0001-7000-8000-0000000e0001",
        limit: 10,
        seriesId: "018f0f90-0001-7000-8000-0000000500a1",
        status: "hidden",
        tenant: { tenantId: "TENANT001" },
        token: "current-token",
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toEqual({
      comments: [mappedComment],
      nextToken: "next-token",
      ok: true,
      previousToken: "",
    });
  });

  it("carries the credit a creator holds on the episode, and nothing for anyone else", async () => {
    mockListComments.mockResolvedValue({
      comments: [
        {
          ...adminComment,
          creator: {
            id: "018f0f80-0003-7000-8000-000000000001",
            name: "Sample Author",
            publicId: "CREATOR001",
          },
        },
        adminComment,
      ],
    });

    const { listComments } = await import("./comment");
    const result = await listComments("TENANT001", "en");

    expect(result.comments.map((comment) => comment.creator)).toEqual([
      { name: "Sample Author", publicId: "CREATOR001" },
      null,
    ]);
  });

  it("reads a state this build does not know as one still awaiting a decision", async () => {
    mockListComments.mockResolvedValue({
      comments: [
        { ...adminComment, hiddenReason: "escalation", status: "quarantined" },
      ],
    });

    const { listComments } = await import("./comment");
    const result = await listComments("TENANT001", "en");

    expect(result.comments[0]?.status).toBe("pending");
    expect(result.comments[0]?.hiddenReason).toBe("unknown");
  });

  it("says when the server refuses the page token the request carried", async () => {
    mockListComments.mockRejectedValue(
      new ConnectError("token is invalid", Code.InvalidArgument)
    );

    const { listComments } = await import("./comment");

    expect(
      await listComments("TENANT001", "en", { token: "issued-elsewhere" })
    ).toMatchObject({ ok: false, rejectedToken: true });
    expect(await listComments("TENANT001", "en")).toMatchObject({
      ok: false,
      rejectedToken: false,
    });
  });

  it("reports a rejected session as a value so the page can raise the redirect", async () => {
    mockListComments.mockRejectedValue(
      new ConnectError("no session", Code.Unauthenticated)
    );

    const { listComments } = await import("./comment");
    const result = await listComments("TENANT001", "en");

    expect(result.ok).toBe(false);
    expect(result.ok === false && result.requiresSignIn).toBe(true);
  });

  it("counts the approval queue", async () => {
    mockCountPendingComments.mockResolvedValue({ pendingCount: 3 });

    const { countPendingComments } = await import("./comment");

    expect(await countPendingComments("TENANT001", "en")).toEqual({
      ok: true,
      pendingCount: 3,
    });
  });

  it("leaves the count at zero when the API refuses it", async () => {
    mockCountPendingComments.mockRejectedValue(
      new ConnectError("forbidden", Code.PermissionDenied)
    );

    const { countPendingComments } = await import("./comment");
    const result = await countPendingComments("TENANT001", "en");

    expect(result.ok).toBe(false);
    expect(result.pendingCount).toBe(0);
  });

  it("sends each action to the RPC that performs it", async () => {
    mockApproveComment.mockResolvedValue({});
    mockHideComment.mockResolvedValue({});
    mockRestoreComment.mockResolvedValue({});
    mockPurgeComment.mockResolvedValue({});

    const { moderateComment } = await import("./comment");

    const input = {
      commentId: "018f0f80-0002-7000-8000-000000000001",
      reason: "Personal information",
      tenantId: "TENANT001",
    };

    await moderateComment({ ...input, action: "approve" }, "en");
    await moderateComment({ ...input, action: "hide" }, "en");
    await moderateComment({ ...input, action: "restore" }, "en");
    await moderateComment({ ...input, action: "purge" }, "en");

    const request = {
      commentId: "018f0f80-0002-7000-8000-000000000001",
      reason: "Personal information",
      tenant: { tenantId: "TENANT001" },
    };

    const headers = { headers: { Authorization: "Bearer session-token" } };
    expect(mockApproveComment).toHaveBeenCalledWith(request, headers);
    expect(mockHideComment).toHaveBeenCalledWith(request, headers);
    expect(mockRestoreComment).toHaveBeenCalledWith(request, headers);
    expect(mockPurgeComment).toHaveBeenCalledWith(request, headers);
  });

  it("says the comment was already handled when it is no longer in that state", async () => {
    mockApproveComment.mockRejectedValue(
      new ConnectError("already moved", Code.FailedPrecondition)
    );

    const { moderateComment } = await import("./comment");

    const result = await moderateComment(
      {
        action: "approve",
        commentId: "018f0f80-0002-7000-8000-000000000001",
        reason: "",
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(result).toEqual({
      message:
        "Another moderator already handled this comment. The list now shows its current state.",
      moved: true,
      ok: false,
    });
  });

  it("marks a comment purged since the list was rendered as moved", async () => {
    mockRestoreComment.mockRejectedValue(
      new ConnectError("comment not found", Code.NotFound)
    );

    const { moderateComment } = await import("./comment");

    const result = await moderateComment(
      {
        action: "restore",
        commentId: "018f0f80-0002-7000-8000-000000000001",
        reason: "",
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(result).toMatchObject({ moved: true, ok: false });
  });

  it("does not mark a refusal for anything else as moved", async () => {
    mockHideComment.mockRejectedValue(
      new ConnectError("reason too long", Code.InvalidArgument)
    );

    const { moderateComment } = await import("./comment");

    const result = await moderateComment(
      {
        action: "hide",
        commentId: "018f0f80-0002-7000-8000-000000000001",
        reason: "",
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(result).toMatchObject({ moved: false, ok: false });
  });

  it("lets a rejected session leave as a throw so the Action can re-authenticate", async () => {
    mockHideComment.mockRejectedValue(
      new ConnectError("no session", Code.Unauthenticated)
    );

    const { moderateComment } = await import("./comment");

    await expect(
      moderateComment(
        {
          action: "hide",
          commentId: "018f0f80-0002-7000-8000-000000000001",
          reason: "",
          tenantId: "TENANT001",
        },
        "en"
      )
    ).rejects.toThrow(ConnectError);
  });

  it("maps one page of reports with the comment each of them is about", async () => {
    mockListCommentReports.mockResolvedValue({
      nextToken: "next-token",
      previousToken: "",
      reports: [commentReport],
    });

    const { listCommentReports } = await import("./comment");

    const result = await listCommentReports("TENANT001", "en", {
      limit: 10,
      status: " open ",
      token: "current-token",
    });

    expect(mockListCommentReports).toHaveBeenCalledWith(
      {
        limit: 10,
        status: "open",
        tenant: { tenantId: "TENANT001" },
        token: "current-token",
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toEqual({
      nextToken: "next-token",
      ok: true,
      previousToken: "",
      reports: [
        {
          comment: mappedComment,
          createdAt: "2026-06-03T00:00:00Z",
          note: "Nothing to do with the episode.",
          reason: "spam",
          reportId: "018f0f80-0001-7000-8000-000000000001",
          reporterName: "Another Reader",
          reporterPublicId: "USER002",
          resolvedAt: "",
          status: "open",
        },
      ],
    });
  });

  it("reads the reason's name from a server that sends no enum", async () => {
    mockListCommentReports.mockResolvedValue({
      reports: [
        {
          ...commentReport,
          commentReportReason: CommentReportReason.UNSPECIFIED,
          reason: "spoiler",
        },
      ],
    });

    const { listCommentReports } = await import("./comment");
    const result = await listCommentReports("TENANT001", "en");

    expect(result.reports[0]?.reason).toBe("spoiler");
  });

  it("reads a report state and a reason this build does not know as work still waiting", async () => {
    mockListCommentReports.mockResolvedValue({
      reports: [
        {
          ...commentReport,
          commentReportReason: 99,
          reason: "impersonation",
          status: "held",
        },
      ],
    });

    const { listCommentReports } = await import("./comment");
    const result = await listCommentReports("TENANT001", "en");

    expect(result.reports[0]?.status).toBe("open");
    expect(result.reports[0]?.reason).toBe("unknown");
  });

  it("sends the decision and which report it is about", async () => {
    mockResolveCommentReport.mockResolvedValue({});

    const { resolveCommentReport } = await import("./comment");

    const result = await resolveCommentReport(
      {
        reason: "Advertising, as reported.",
        reportId: "018f0f80-0001-7000-8000-000000000001",
        resolution: "resolved",
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(mockResolveCommentReport).toHaveBeenCalledWith(
      {
        reason: "Advertising, as reported.",
        reportId: "018f0f80-0001-7000-8000-000000000001",
        resolution: "resolved",
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toEqual({ ok: true });
  });

  it("says the report was already decided when another moderator got there first", async () => {
    mockResolveCommentReport.mockRejectedValue(
      new ConnectError("already decided", Code.FailedPrecondition)
    );

    const { resolveCommentReport } = await import("./comment");

    const result = await resolveCommentReport(
      {
        reason: "",
        reportId: "018f0f80-0001-7000-8000-000000000001",
        resolution: "rejected",
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(result).toEqual({
      message:
        "Another moderator already decided this report. The queue now shows its current state.",
      moved: true,
      ok: false,
    });
  });
});

describe("a failure no copy describes", () => {
  const calls: [
    name: string,
    rpc: Mock,
    call: (lib: typeof CommentModule) => Promise<{ ok: boolean }>,
  ][] = [
    [
      "countPendingComments",
      mockCountPendingComments,
      (lib) => lib.countPendingComments("TENANT001", "en"),
    ],
    [
      "listCommentReports",
      mockListCommentReports,
      (lib) => lib.listCommentReports("TENANT001", "en"),
    ],
    [
      "listComments",
      mockListComments,
      (lib) => lib.listComments("TENANT001", "en"),
    ],
    [
      "moderateComment",
      mockHideComment,
      (lib) =>
        lib.moderateComment(
          {
            action: "hide",
            commentId: "018f0f80-0001-7000-8000-000000000001",
            reason: "",
            tenantId: "TENANT001",
          },
          "en"
        ),
    ],
    [
      "resolveCommentReport",
      mockResolveCommentReport,
      (lib) =>
        lib.resolveCommentReport(
          {
            reason: "",
            reportId: "018f0f80-0001-7000-8000-000000000001",
            resolution: "resolved",
            tenantId: "TENANT001",
          },
          "en"
        ),
    ],
  ];

  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it.each(calls)("%s rethrows it", async (_, rpc, call) => {
    const error = new ConnectError("boom", Code.Internal);
    rpc.mockRejectedValueOnce(error);

    await expect(call(await import("./comment"))).rejects.toBe(error);
  });
});
