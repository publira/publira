import { EpisodeReviewState } from "@publira/api-client/admin/types";
import { Code, ConnectError } from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockVerifyAdminPageSession } = vi.hoisted(() => ({
  mockVerifyAdminPageSession: vi.fn(() =>
    Promise.resolve({ locale: "en" as const, tenantId: "TENANT001" })
  ),
}));

vi.mock("./admin-page-session", () => ({
  verifyAdminPageSession: mockVerifyAdminPageSession,
}));

const {
  mockApproveEpisodeApi,
  mockCacheLife,
  mockCacheTag,
  mockGetAccessToken,
  mockListEpisodeReviewsApi,
  mockListEpisodesInReviewApi,
  mockReturnEpisodeApi,
  mockSubmitEpisodeForReviewApi,
} = vi.hoisted(() => ({
  mockApproveEpisodeApi: vi.fn(),
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockListEpisodeReviewsApi: vi.fn(),
  mockListEpisodesInReviewApi: vi.fn(),
  mockReturnEpisodeApi: vi.fn(),
  mockSubmitEpisodeForReviewApi: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

vi.mock("./episode", () => ({
  episodeCacheTag: (tenantId: string, episodeId: string) =>
    `tenant:${tenantId}:episodes:${episodeId}`,
  episodePublicationCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:series:detail`,
  episodesCacheTag: (tenantId: string) => `tenant:${tenantId}:episodes`,
}));

vi.mock("./session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("./api-client", () => ({
  apiClient: {
    series: {
      approveEpisode: mockApproveEpisodeApi,
      listEpisodeReviews: mockListEpisodeReviewsApi,
      listEpisodesInReview: mockListEpisodesInReviewApi,
      returnEpisode: mockReturnEpisodeApi,
      submitEpisodeForReview: mockSubmitEpisodeForReviewApi,
    },
  },
  withServiceHeaders: () => ({
    headers: { Authorization: "Bearer service-token" },
  }),
  withSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
}));

const target = { episodeId: "EPISODE001-ID", tenantId: "TENANT001" };

const rounds = (...states: EpisodeReviewState[]) => ({
  rounds: states.map((state) => ({ state })),
});

describe("episode-review", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  describe("withReviewReopened", () => {
    it("says that a save took the approval back, past the cached rounds", async () => {
      const save = vi.fn(() => Promise.resolve({ ok: true, saved: 1 }));
      mockListEpisodeReviewsApi
        .mockResolvedValueOnce(
          rounds(EpisodeReviewState.RETURNED, EpisodeReviewState.APPROVED)
        )
        .mockImplementationOnce(() => {
          expect(save).toHaveBeenCalledOnce();

          return Promise.resolve(
            rounds(
              EpisodeReviewState.RETURNED,
              EpisodeReviewState.APPROVED,
              EpisodeReviewState.IN_REVIEW
            )
          );
        });

      const { withReviewReopened } = await import("./episode-review");

      await expect(withReviewReopened(target, save)).resolves.toEqual({
        ok: true,
        reviewReopened: true,
        saved: 1,
      });
      expect(mockListEpisodeReviewsApi).toHaveBeenCalledWith(
        { episodeId: "EPISODE001-ID", tenant: { tenantId: "TENANT001" } },
        { headers: { Authorization: "Bearer session-token" } }
      );
    });

    it("says nothing of an approval the save left standing", async () => {
      mockListEpisodeReviewsApi.mockResolvedValue(
        rounds(EpisodeReviewState.APPROVED)
      );

      const { withReviewReopened } = await import("./episode-review");

      await expect(
        withReviewReopened(target, () => Promise.resolve({ ok: true }))
      ).resolves.toEqual({ ok: true, reviewReopened: false });
    });

    it.each([
      ["never submitted", []],
      ["in review already", [EpisodeReviewState.IN_REVIEW]],
      ["returned", [EpisodeReviewState.RETURNED]],
    ])("reads nothing after saving an episode %s", async (_, states) => {
      mockListEpisodeReviewsApi.mockResolvedValueOnce(rounds(...states));

      const { withReviewReopened } = await import("./episode-review");

      await expect(
        withReviewReopened(target, () => Promise.resolve({ ok: true }))
      ).resolves.toEqual({ ok: true, reviewReopened: false });
      expect(mockListEpisodeReviewsApi).toHaveBeenCalledOnce();
    });

    it("passes a refused save on", async () => {
      mockListEpisodeReviewsApi.mockResolvedValueOnce(
        rounds(EpisodeReviewState.APPROVED)
      );

      const { withReviewReopened } = await import("./episode-review");

      await expect(
        withReviewReopened(target, () =>
          Promise.resolve({ message: "Refused.", ok: false })
        )
      ).resolves.toEqual({
        message: "Refused.",
        ok: false,
        reviewReopened: false,
      });
      expect(mockListEpisodeReviewsApi).toHaveBeenCalledOnce();
    });

    it("saves all the same when the rounds cannot be read", async () => {
      const warn = vi.spyOn(console, "warn").mockReturnValue();
      const error = new ConnectError("down", Code.Unavailable);
      mockListEpisodeReviewsApi.mockRejectedValueOnce(error);

      const { withReviewReopened } = await import("./episode-review");

      await expect(
        withReviewReopened(target, () => Promise.resolve({ ok: true }))
      ).resolves.toEqual({ ok: true, reviewReopened: false });
      expect(warn).toHaveBeenCalledWith(
        "[web-admin] readLatestReviewState failed",
        error
      );
      warn.mockRestore();
    });

    it("leaves a request without a session to the save", async () => {
      mockGetAccessToken.mockResolvedValue(null);
      const save = vi.fn(() => Promise.resolve({ ok: false }));

      const { withReviewReopened } = await import("./episode-review");
      await withReviewReopened(target, save);

      expect(save).toHaveBeenCalledOnce();
      expect(mockListEpisodeReviewsApi).not.toHaveBeenCalled();
    });
  });

  describe("listEpisodeReviews", () => {
    it("lists the rounds in the order the API gives, under the episode tags", async () => {
      mockListEpisodeReviewsApi.mockResolvedValueOnce({
        rounds: [
          {
            comment: "Fix page 3.",
            decidedAt: "2026-11-02T10:00:00Z",
            decidedByName: "Admin",
            id: "ROUND1",
            state: EpisodeReviewState.RETURNED,
            submittedAt: "2026-11-01T10:00:00Z",
            submittedByName: "Editor",
          },
          {
            comment: "",
            decidedAt: "",
            decidedByName: "",
            id: "ROUND2",
            state: EpisodeReviewState.IN_REVIEW,
            submittedAt: "2026-11-03T10:00:00Z",
            submittedByName: "",
          },
        ],
      });

      const { listEpisodeReviews } = await import("./episode-review");

      const result = await listEpisodeReviews({ episodeId: "EPISODE001-ID" });

      expect(result).toEqual({
        ok: true,
        rounds: [
          {
            comment: "Fix page 3.",
            decidedAt: "2026-11-02T10:00:00Z",
            decidedByName: "Admin",
            id: "ROUND1",
            state: "returned",
            submittedAt: "2026-11-01T10:00:00Z",
            submittedByName: "Editor",
          },
          {
            comment: "",
            decidedAt: "",
            decidedByName: "",
            id: "ROUND2",
            state: "in_review",
            submittedAt: "2026-11-03T10:00:00Z",
            submittedByName: "",
          },
        ],
      });
      expect(mockListEpisodeReviewsApi).toHaveBeenCalledWith(
        { episodeId: "EPISODE001-ID", tenant: { tenantId: "TENANT001" } },
        { headers: { Authorization: "Bearer service-token" } }
      );
      // Every episode write can open a round, and every one clears these.
      expect(mockCacheTag).toHaveBeenCalledWith("tenant:TENANT001:episodes");
      expect(mockCacheTag).toHaveBeenCalledWith(
        "tenant:TENANT001:episodes:EPISODE001-ID"
      );
      // An API key's write clears this one alone.
      expect(mockCacheTag).toHaveBeenCalledWith(
        "tenant:TENANT001:series:detail"
      );
      // An account renamed on the storefront clears none of them.
      expect(mockCacheLife).toHaveBeenCalledWith("minutes");
      expect(mockGetAccessToken).not.toHaveBeenCalled();
    });

    it("leaves out a round in a state this build does not know", async () => {
      mockListEpisodeReviewsApi.mockResolvedValueOnce({
        rounds: [
          {
            id: "ROUND1",
            // SAFETY: a value no member of the enum holds, which is what a
            // newer server's state reads as on this build.
            state: 99 as EpisodeReviewState,
            submittedAt: "2026-11-01T10:00:00Z",
          },
        ],
      });

      const { listEpisodeReviews } = await import("./episode-review");

      expect(await listEpisodeReviews({ episodeId: "EPISODE001-ID" })).toEqual({
        ok: true,
        rounds: [],
      });
    });

    it("confirms the operator of the screen's tenant before listEpisodeReviews reads anything", async () => {
      const redirect = new Error("NEXT_REDIRECT");
      mockVerifyAdminPageSession.mockRejectedValueOnce(redirect);

      const { listEpisodeReviews } = await import("./episode-review");

      await expect(
        listEpisodeReviews({ episodeId: "EPISODE001-ID" })
      ).rejects.toBe(redirect);
      expect(mockListEpisodeReviewsApi).not.toHaveBeenCalled();
    });
  });

  describe("listEpisodesInReview", () => {
    it("lists one page in the order the API gives, and marks what was returned before", async () => {
      mockListEpisodesInReviewApi.mockResolvedValueOnce({
        episodes: [
          {
            episodePublicId: "EP001",
            episodeTitle: "Episode 1",
            returnedRoundCount: 1,
            roundCount: 2,
            scheduledAt: "2026-11-10T10:00:00Z",
            seriesPublicId: "SR001",
            seriesTitle: "Series 1",
            submittedAt: "2026-11-03T10:00:00Z",
            submittedByName: "Editor",
          },
          {
            episodePublicId: "EP002",
            episodeTitle: "Episode 2",
            returnedRoundCount: 0,
            // Approved once and then edited, which is not a return.
            roundCount: 2,
            scheduledAt: "2026-11-11T10:00:00Z",
            seriesPublicId: "SR002",
            seriesTitle: "Series 2",
            submittedAt: "2026-11-02T10:00:00Z",
            submittedByName: "",
          },
        ],
        nextToken: "NEXT",
        previousToken: "",
      });

      const { listEpisodesInReview } = await import("./episode-review");

      expect(await listEpisodesInReview({ token: "HERE" })).toEqual({
        episodes: [
          {
            episodePublicId: "EP001",
            episodeTitle: "Episode 1",
            returnedBefore: true,
            scheduledAt: "2026-11-10T10:00:00Z",
            seriesPublicId: "SR001",
            seriesTitle: "Series 1",
            submittedAt: "2026-11-03T10:00:00Z",
            submittedByName: "Editor",
          },
          {
            episodePublicId: "EP002",
            episodeTitle: "Episode 2",
            returnedBefore: false,
            scheduledAt: "2026-11-11T10:00:00Z",
            seriesPublicId: "SR002",
            seriesTitle: "Series 2",
            submittedAt: "2026-11-02T10:00:00Z",
            submittedByName: "",
          },
        ],
        nextToken: "NEXT",
        ok: true,
        previousToken: "",
      });
      expect(mockListEpisodesInReviewApi).toHaveBeenCalledWith(
        { limit: 20, tenant: { tenantId: "TENANT001" }, token: "HERE" },
        { headers: { Authorization: "Bearer service-token" } }
      );
    });

    it("files the list under the tags of the episodes and of their series' titles", async () => {
      mockListEpisodesInReviewApi.mockResolvedValueOnce({ episodes: [] });

      const { listEpisodesInReview } = await import("./episode-review");
      const { tenantDashboardCacheTag } = await import("./dashboard");

      await listEpisodesInReview();

      expect(mockCacheTag).toHaveBeenCalledWith("tenant:TENANT001:episodes");
      expect(mockCacheTag).toHaveBeenCalledWith(
        "tenant:TENANT001:series:detail"
      );
      expect(mockCacheTag).toHaveBeenCalledWith(
        tenantDashboardCacheTag("TENANT001")
      );
      // An account renamed on the storefront clears none of them.
      expect(mockCacheLife).toHaveBeenCalledWith("minutes");
    });

    it("words a list that could not be read and caches nothing", async () => {
      mockListEpisodesInReviewApi.mockRejectedValueOnce(
        new ConnectError("upstream down", Code.Unavailable)
      );

      const { listEpisodesInReview } = await import("./episode-review");

      expect(await listEpisodesInReview()).toEqual({
        message: "Could not connect to the server. Please try again later.",
        ok: false,
      });
      expect(mockCacheLife).toHaveBeenCalledWith({
        expire: 0,
        revalidate: 0,
        stale: 0,
      });
    });

    it("confirms the operator of the screen's tenant before listEpisodesInReview reads anything", async () => {
      const redirect = new Error("NEXT_REDIRECT");
      mockVerifyAdminPageSession.mockRejectedValueOnce(redirect);

      const { listEpisodesInReview } = await import("./episode-review");

      await expect(listEpisodesInReview()).rejects.toBe(redirect);
      expect(mockListEpisodesInReviewApi).not.toHaveBeenCalled();
    });
  });

  describe("the review writes", () => {
    it("submits the episode with the operator's session", async () => {
      mockSubmitEpisodeForReviewApi.mockResolvedValueOnce({});

      const { submitEpisodeForReview } = await import("./episode-review");

      expect(await submitEpisodeForReview(target, "en")).toEqual({ ok: true });
      expect(mockSubmitEpisodeForReviewApi).toHaveBeenCalledWith(
        { episodeId: "EPISODE001-ID", tenant: { tenantId: "TENANT001" } },
        { headers: { Authorization: "Bearer session-token" } }
      );
    });

    it("approves with the comment", async () => {
      mockApproveEpisodeApi.mockResolvedValueOnce({});

      const { approveEpisode } = await import("./episode-review");

      await approveEpisode({ ...target, comment: "Good." }, "en");

      expect(mockApproveEpisodeApi).toHaveBeenCalledWith(
        {
          comment: "Good.",
          episodeId: "EPISODE001-ID",
          tenant: { tenantId: "TENANT001" },
        },
        { headers: { Authorization: "Bearer session-token" } }
      );
    });

    it("returns with the comment", async () => {
      mockReturnEpisodeApi.mockResolvedValueOnce({});

      const { returnEpisode } = await import("./episode-review");

      await returnEpisode({ ...target, comment: "Fix it." }, "en");

      expect(mockReturnEpisodeApi).toHaveBeenCalledWith(
        {
          comment: "Fix it.",
          episodeId: "EPISODE001-ID",
          tenant: { tenantId: "TENANT001" },
        },
        { headers: { Authorization: "Bearer session-token" } }
      );
    });

    it("says to reload when the episode moved on since the screen was read", async () => {
      mockApproveEpisodeApi.mockRejectedValueOnce(
        new ConnectError("not in review", Code.FailedPrecondition)
      );

      const { approveEpisode } = await import("./episode-review");

      expect(await approveEpisode({ ...target, comment: "" }, "en")).toEqual({
        message:
          "This episode's review has changed since the page was loaded. Reload the page to see where it stands.",
        ok: false,
      });
    });

    it("refuses to write without a session", async () => {
      mockGetAccessToken.mockResolvedValue("");

      const { returnEpisode } = await import("./episode-review");

      const result = await returnEpisode({ ...target, comment: "x" }, "en");

      expect(result.ok).toBe(false);
      expect(mockReturnEpisodeApi).not.toHaveBeenCalled();
    });
  });
});
