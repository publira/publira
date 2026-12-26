import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  endedSessionError,
  runRealSessionReauthOnce,
} from "#lib/auth-session.testing";

const {
  mockAssertSameOrigin,
  mockPostEpisodeComment,
  mockRedirect,
  mockReportEpisodeComment,
  mockUpdateTag,
  mockWithdrawEpisodeComment,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockPostEpisodeComment: vi.fn(),
  mockRedirect: vi.fn((path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  }),
  mockReportEpisodeComment: vi.fn(),
  mockUpdateTag: vi.fn(),
  mockWithdrawEpisodeComment: vi.fn(),
}));

const mockWithPublicSessionReauth = await vi.hoisted(async () => {
  const { createSessionReauthMock } = await import("#lib/auth-session.testing");

  return createSessionReauthMock();
});

vi.mock("next/cache", () => ({ updateTag: mockUpdateTag }));

vi.mock("next/headers", () => ({ cookies: () => ({ get: vi.fn() }) }));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

vi.mock("#lib/comments", () => ({
  EPISODE_COMMENT_REPORT_REASONS: ["spam", "abuse", "spoiler", "other"],
  episodeCommentsCacheTag: (tenantId: string, episodePublicId: string) =>
    `tenant:${tenantId}:episode:${episodePublicId}:comments`,
  postEpisodeComment: mockPostEpisodeComment,
  reportEpisodeComment: mockReportEpisodeComment,
  withdrawEpisodeComment: mockWithdrawEpisodeComment,
}));

vi.mock("#lib/auth-session", () => ({
  withPublicSessionReauth: mockWithPublicSessionReauth,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/session", () => ({
  resolveAccessToken: () => Promise.resolve("access-token"),
}));

vi.mock("#lib/tenant", () => ({ getTenantDefaultLocale: () => "en" }));

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const episodeId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const commentId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const returnTo = "/series/SeriesAAAAA1/episodes/EpisodeAAAA1";

const episodeCommentsTag = `tenant:${tenantId}:episode:EpisodeAAAA1:comments`;
const creatorCommentsTag = `tenant:${tenantId}:creator-pages:comments`;

const formData = (values: Record<string, string>): FormData => {
  const data = new FormData();

  for (const [name, value] of Object.entries(values)) {
    data.set(name, value);
  }

  return data;
};

const postForm = (values: Record<string, string> = {}): FormData =>
  formData({
    body: "Loved the last page.",
    episodeId,
    episodePublicId: "EpisodeAAAA1",
    locale: "en",
    returnTo,
    tenantId,
    ...values,
  });

const withdrawForm = (values: Record<string, string> = {}): FormData =>
  formData({
    commentId,
    episodePublicId: "EpisodeAAAA1",
    locale: "en",
    returnTo,
    tenantId,
    ...values,
  });

const reportForm = (values: Record<string, string> = {}): FormData =>
  formData({
    commentId,
    locale: "en",
    note: "",
    reason: "spam",
    returnTo,
    tenantId,
    ...values,
  });

const importActions = () => import("./comment-actions");

type ActionsModule = Awaited<ReturnType<typeof importActions>>;

const signInRedirect = () => {
  mockWithPublicSessionReauth.mockImplementationOnce(
    (locale: string, path: string) => {
      throw new Error(`NEXT_REDIRECT:/${locale}/login?returnTo=${path}`);
    }
  );
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
  mockPostEpisodeComment.mockResolvedValue({
    awaitingApproval: false,
    ok: true,
  });
  mockWithdrawEpisodeComment.mockResolvedValue({ ok: true });
  mockReportEpisodeComment.mockResolvedValue({ ok: true });
});

describe("postEpisodeCommentAction", () => {
  it("posts the trimmed comment and clears the episode's and the Authors' comment lists", async () => {
    const { postEpisodeCommentAction } = await import("./comment-actions");

    const result = await postEpisodeCommentAction(
      null,
      postForm({ body: "  Loved the last page.  " })
    );

    expect(result).toEqual({
      message: "Your comment has been posted.",
      ok: true,
    });
    expect(mockWithPublicSessionReauth).toHaveBeenCalledWith(
      "en",
      returnTo,
      expect.any(Function),
      tenantId
    );
    expect(mockPostEpisodeComment).toHaveBeenCalledWith({
      episodeId,
      tenantId,
      body: "Loved the last page.",
      locale: "en",
    });
    expect(mockUpdateTag.mock.calls).toEqual([
      [episodeCommentsTag],
      [creatorCommentsTag],
    ]);
  });

  it("tells the reader a comment waits for approval when the tenant holds it", async () => {
    mockPostEpisodeComment.mockResolvedValueOnce({
      awaitingApproval: true,
      ok: true,
    });

    const { postEpisodeCommentAction } = await import("./comment-actions");

    await expect(postEpisodeCommentAction(null, postForm())).resolves.toEqual({
      message:
        "Your comment has been sent for approval. It appears here once a moderator approves it.",
      ok: true,
    });
  });

  it("sends a reader without a session to sign in before posting", async () => {
    signInRedirect();

    const { postEpisodeCommentAction } = await import("./comment-actions");

    await expect(postEpisodeCommentAction(null, postForm())).rejects.toThrow(
      `NEXT_REDIRECT:/en/login?returnTo=${returnTo}`
    );
    expect(mockPostEpisodeComment).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("refuses an empty comment without posting it", async () => {
    const { postEpisodeCommentAction } = await import("./comment-actions");

    const result = await postEpisodeCommentAction(
      null,
      postForm({ body: "   " })
    );

    expect(result).toEqual({
      message: "Write something before posting.",
      ok: false,
    });
    expect(mockWithPublicSessionReauth).not.toHaveBeenCalled();
    expect(mockPostEpisodeComment).not.toHaveBeenCalled();
  });

  it("refuses a comment longer than the API accepts, counting code points", async () => {
    const { postEpisodeCommentAction } = await import("./comment-actions");

    await expect(
      postEpisodeCommentAction(null, postForm({ body: "😀".repeat(1000) }))
    ).resolves.toMatchObject({ ok: true });

    const result = await postEpisodeCommentAction(
      null,
      postForm({ body: "a".repeat(1001) })
    );

    expect(result).toEqual({
      message: "A comment can be at most 1,000 characters.",
      ok: false,
    });
    expect(mockPostEpisodeComment).toHaveBeenCalledOnce();
  });

  it("refuses an episode the form does not name by its ID", async () => {
    const { postEpisodeCommentAction } = await import("./comment-actions");

    const result = await postEpisodeCommentAction(
      null,
      postForm({ episodeId: "EpisodeAAAA1" })
    );

    expect(result?.ok).toBe(false);
    expect(mockPostEpisodeComment).not.toHaveBeenCalled();
  });

  it("refuses a form that names no tenant", async () => {
    const { postEpisodeCommentAction } = await import("./comment-actions");

    const result = await postEpisodeCommentAction(
      null,
      postForm({ tenantId: "" })
    );

    expect(result?.ok).toBe(false);
    expect(mockPostEpisodeComment).not.toHaveBeenCalled();
  });

  it("refuses a form that names no supported locale", async () => {
    const { postEpisodeCommentAction } = await import("./comment-actions");

    await expect(
      postEpisodeCommentAction(null, postForm({ locale: "xx" }))
    ).rejects.toThrow("locale names no supported locale: xx");
    expect(mockPostEpisodeComment).not.toHaveBeenCalled();
  });

  it("returns the API's refusal to the form and clears nothing", async () => {
    mockPostEpisodeComment.mockResolvedValueOnce({
      message: "Could not post the comment. Please try again later.",
      ok: false,
    });

    const { postEpisodeCommentAction } = await import("./comment-actions");

    await expect(postEpisodeCommentAction(null, postForm())).resolves.toEqual({
      message: "Could not post the comment. Please try again later.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("withdrawEpisodeCommentAction", () => {
  it("withdraws the comment and clears the episode's and the Authors' comment lists", async () => {
    const { withdrawEpisodeCommentAction } = await import("./comment-actions");

    const result = await withdrawEpisodeCommentAction(null, withdrawForm());

    expect(result).toEqual({
      message: "Your comment has been deleted.",
      ok: true,
    });
    expect(mockWithPublicSessionReauth).toHaveBeenCalledWith(
      "en",
      returnTo,
      expect.any(Function),
      tenantId
    );
    expect(mockWithdrawEpisodeComment).toHaveBeenCalledWith({
      commentId,
      tenantId,
      locale: "en",
    });
    expect(mockUpdateTag.mock.calls).toEqual([
      [episodeCommentsTag],
      [creatorCommentsTag],
    ]);
  });

  it("sends a reader without a session to sign in before withdrawing", async () => {
    signInRedirect();

    const { withdrawEpisodeCommentAction } = await import("./comment-actions");

    await expect(
      withdrawEpisodeCommentAction(null, withdrawForm())
    ).rejects.toThrow(`NEXT_REDIRECT:/en/login?returnTo=${returnTo}`);
    expect(mockWithdrawEpisodeComment).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("refuses a comment the form does not name by its ID", async () => {
    const { withdrawEpisodeCommentAction } = await import("./comment-actions");

    const result = await withdrawEpisodeCommentAction(
      null,
      withdrawForm({ commentId: "COMMENT_001" })
    );

    expect(result?.ok).toBe(false);
    expect(mockWithdrawEpisodeComment).not.toHaveBeenCalled();
  });

  it.each([
    ["an empty episode public ID", ""],
    ["a malformed episode public ID", "../settings"],
  ])("refuses %s", async (_label, episodePublicId) => {
    const { withdrawEpisodeCommentAction } = await import("./comment-actions");

    const result = await withdrawEpisodeCommentAction(
      null,
      withdrawForm({ episodePublicId })
    );

    expect(result?.ok).toBe(false);
    expect(mockWithdrawEpisodeComment).not.toHaveBeenCalled();
  });

  it("returns the API's refusal to the form and clears nothing", async () => {
    mockWithdrawEpisodeComment.mockResolvedValueOnce({
      message: "Could not delete the comment. Please try again later.",
      ok: false,
    });

    const { withdrawEpisodeCommentAction } = await import("./comment-actions");

    await expect(
      withdrawEpisodeCommentAction(null, withdrawForm())
    ).resolves.toEqual({
      message: "Could not delete the comment. Please try again later.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("reportEpisodeCommentAction", () => {
  it("sends the report with the trimmed note and leaves the comment list cached", async () => {
    const { reportEpisodeCommentAction } = await import("./comment-actions");

    const result = await reportEpisodeCommentAction(
      null,
      reportForm({ note: "  Reveals the ending.  ", reason: "spoiler" })
    );

    expect(result).toEqual({
      message: "Thank you. Your report has been sent to the moderators.",
      ok: true,
    });
    expect(mockWithPublicSessionReauth).toHaveBeenCalledWith(
      "en",
      returnTo,
      expect.any(Function),
      tenantId
    );
    expect(mockReportEpisodeComment).toHaveBeenCalledWith({
      commentId,
      tenantId,
      locale: "en",
      note: "Reveals the ending.",
      reason: "spoiler",
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("sends a reader without a session to sign in before reporting", async () => {
    signInRedirect();

    const { reportEpisodeCommentAction } = await import("./comment-actions");

    await expect(
      reportEpisodeCommentAction(null, reportForm())
    ).rejects.toThrow(`NEXT_REDIRECT:/en/login?returnTo=${returnTo}`);
    expect(mockReportEpisodeComment).not.toHaveBeenCalled();
  });

  it("refuses a reason the chooser does not offer", async () => {
    const { reportEpisodeCommentAction } = await import("./comment-actions");

    const result = await reportEpisodeCommentAction(
      null,
      reportForm({ reason: "boring" })
    );

    expect(result).toEqual({
      message: "Pick a reason for the report.",
      ok: false,
    });
    expect(mockReportEpisodeComment).not.toHaveBeenCalled();
  });

  it("refuses a note longer than the API accepts, counting code points", async () => {
    const { reportEpisodeCommentAction } = await import("./comment-actions");

    await expect(
      reportEpisodeCommentAction(null, reportForm({ note: "😀".repeat(1000) }))
    ).resolves.toMatchObject({ ok: true });

    const result = await reportEpisodeCommentAction(
      null,
      reportForm({ note: "a".repeat(1001) })
    );

    expect(result).toEqual({
      message: "A note can be at most 1,000 characters.",
      ok: false,
    });
    expect(mockReportEpisodeComment).toHaveBeenCalledOnce();
  });

  it("refuses a comment the form does not name by its ID", async () => {
    const { reportEpisodeCommentAction } = await import("./comment-actions");

    const result = await reportEpisodeCommentAction(
      null,
      reportForm({ commentId: "COMMENT_001" })
    );

    expect(result?.ok).toBe(false);
    expect(mockReportEpisodeComment).not.toHaveBeenCalled();
  });

  it("returns the API's refusal to the form", async () => {
    mockReportEpisodeComment.mockResolvedValueOnce({
      message: "Could not send the report. Please try again later.",
      ok: false,
    });

    const { reportEpisodeCommentAction } = await import("./comment-actions");

    await expect(
      reportEpisodeCommentAction(null, reportForm())
    ).resolves.toEqual({
      message: "Could not send the report. Please try again later.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("a request from another origin", () => {
  it.each([
    [
      "postEpisodeCommentAction",
      async () => {
        const { postEpisodeCommentAction } = await import("./comment-actions");

        return postEpisodeCommentAction(null, postForm());
      },
    ],
    [
      "withdrawEpisodeCommentAction",
      async () => {
        const { withdrawEpisodeCommentAction } =
          await import("./comment-actions");

        return withdrawEpisodeCommentAction(null, withdrawForm());
      },
    ],
    [
      "reportEpisodeCommentAction",
      async () => {
        const { reportEpisodeCommentAction } =
          await import("./comment-actions");

        return reportEpisodeCommentAction(null, reportForm());
      },
    ],
  ])("%s is refused before anything is sent", async (_name, run) => {
    mockAssertSameOrigin.mockRejectedValueOnce(
      new Error("cross-origin request")
    );

    await expect(run()).rejects.toThrow("cross-origin request");
    expect(mockWithPublicSessionReauth).not.toHaveBeenCalled();
    expect(mockPostEpisodeComment).not.toHaveBeenCalled();
    expect(mockWithdrawEpisodeComment).not.toHaveBeenCalled();
    expect(mockReportEpisodeComment).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("a session the API turns away", () => {
  it.each([
    [
      "postEpisodeCommentAction",
      (loaded: ActionsModule) =>
        loaded.postEpisodeCommentAction(null, postForm()),
      mockPostEpisodeComment,
    ],
    [
      "withdrawEpisodeCommentAction",
      (loaded: ActionsModule) =>
        loaded.withdrawEpisodeCommentAction(null, withdrawForm()),
      mockWithdrawEpisodeComment,
    ],
    [
      "reportEpisodeCommentAction",
      (loaded: ActionsModule) =>
        loaded.reportEpisodeCommentAction(null, reportForm()),
      mockReportEpisodeComment,
    ],
  ])(
    "%s sends the reader to sign in and back to the episode",
    async (_name, run, write) => {
      write.mockRejectedValueOnce(endedSessionError());
      await runRealSessionReauthOnce(mockWithPublicSessionReauth);
      const loaded = await importActions();

      await expect(run(loaded)).rejects.toThrow(
        "NEXT_REDIRECT:/login?returnTo=%2Fseries%2FSeriesAAAAA1%2Fepisodes%2FEpisodeAAAA1&reason=session_revoked"
      );
      expect(mockWithPublicSessionReauth).toHaveBeenCalledExactlyOnceWith(
        "en",
        returnTo,
        expect.any(Function),
        tenantId
      );
    }
  );
});
