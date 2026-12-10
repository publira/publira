import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockAssertSameOrigin,
  mockRateEpisode,
  mockRequirePublicSession,
  mockUpdateTag,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockRateEpisode: vi.fn(),
  mockRequirePublicSession: vi.fn(),
  mockUpdateTag: vi.fn(),
}));

vi.mock("next/cache", () => ({ updateTag: mockUpdateTag }));

vi.mock("./auth-session", () => ({
  requirePublicSession: mockRequirePublicSession,
  withPublicSessionReauth: <Result>(
    _locale: string,
    _returnTo: string,
    run: () => Promise<Result>
  ) => run(),
}));

vi.mock("./csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("./episode-rating", async () => {
  const { tenantEpisodeRatingsTag } = await import("./cache-tags");
  const { MAX_EPISODE_REACTION_SCORE } = await import("./episode-rating-state");

  return {
    MAX_EPISODE_REACTION_SCORE,
    episodeRatingsCacheTag: tenantEpisodeRatingsTag,
    rateEpisode: mockRateEpisode,
  };
});

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const episodeId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const returnTo = "/series/SERIES01/episodes/EP01";

const form = (values: Record<string, string> = {}): FormData => {
  const data = new FormData();

  for (const [name, value] of Object.entries({
    episodeId,
    locale: "en",
    presses: "1",
    returnTo,
    seriesPublicId: "SERIES01",
    tenantId,
    ...values,
  })) {
    data.set(name, value);
  }

  return data;
};

beforeEach(() => {
  vi.clearAllMocks();
  mockRequirePublicSession.mockResolvedValue("session-token");
});

describe("rateEpisodeAction", () => {
  it("records the presses and clears the reader's reaction and the series' public reads", async () => {
    mockRateEpisode.mockResolvedValueOnce({
      mode: "multiple",
      ok: true,
      ratingCount: 12n,
      score: 3,
    });

    const { rateEpisodeAction } = await import("./episode-rating-actions");

    await expect(
      rateEpisodeAction(null, form({ presses: "3" }))
    ).resolves.toEqual({ ok: true, ratingCount: 12n, score: 3 });

    expect(mockRequirePublicSession).toHaveBeenCalledWith(
      "en",
      returnTo,
      tenantId
    );
    expect(mockRateEpisode).toHaveBeenCalledWith({
      episodeId,
      tenantId,
      locale: "en",
      presses: 3,
    });
    expect(mockUpdateTag.mock.calls).toEqual([
      [`tenant:${tenantId}:episode-ratings`],
      [`tenant:${tenantId}:series:detail`],
      [`tenant:${tenantId}:series:SERIES01`],
    ]);
  });

  it.each(["1", "5"])(
    "accepts %s presses, inside the range the control offers",
    async (presses) => {
      mockRateEpisode.mockResolvedValueOnce({
        mode: "multiple",
        ok: true,
        ratingCount: 1n,
        score: Number(presses),
      });

      const { rateEpisodeAction } = await import("./episode-rating-actions");

      await expect(
        rateEpisodeAction(null, form({ presses }))
      ).resolves.toMatchObject({ ok: true });
      expect(mockRateEpisode).toHaveBeenCalledWith(
        expect.objectContaining({ presses: Number(presses) })
      );
    }
  );

  it.each<[string, Record<string, string>]>([
    ["no presses", { presses: "0" }],
    ["more presses than the maximum score", { presses: "6" }],
    ["a fraction of a press", { presses: "1.5" }],
    ["presses that are not a number", { presses: "many" }],
    ["an episode id that is not a UUID", { episodeId: "EP01" }],
    ["an empty series public id", { seriesPublicId: "" }],
    ["an over-long series public id", { seriesPublicId: "S".repeat(65) }],
    ["a tenant id that is not one", { tenantId: "not-a-tenant" }],
  ])(
    "refuses %s without asking for a session or reaching the API",
    async (_label, override) => {
      const { rateEpisodeAction } = await import("./episode-rating-actions");

      await expect(rateEpisodeAction(null, form(override))).resolves.toEqual({
        message: "Please check the information you entered.",
        ok: false,
      });
      expect(mockRequirePublicSession).not.toHaveBeenCalled();
      expect(mockRateEpisode).not.toHaveBeenCalled();
      expect(mockUpdateTag).not.toHaveBeenCalled();
    }
  );

  it("throws on a locale this site does not serve, having nothing to answer in", async () => {
    const { rateEpisodeAction } = await import("./episode-rating-actions");

    await expect(
      rateEpisodeAction(null, form({ locale: "de" }))
    ).rejects.toThrow(/locale/u);
    expect(mockRateEpisode).not.toHaveBeenCalled();
  });

  it("sends a reader without a session to sign in, back to the episode", async () => {
    mockRequirePublicSession.mockRejectedValueOnce(
      new Error(`NEXT_REDIRECT:/en/login?returnTo=${returnTo}`)
    );

    const { rateEpisodeAction } = await import("./episode-rating-actions");

    await expect(rateEpisodeAction(null, form())).rejects.toThrow(
      `NEXT_REDIRECT:/en/login?returnTo=${returnTo}`
    );
    expect(mockRateEpisode).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("answers the API's refusal and clears nothing", async () => {
    mockRateEpisode.mockResolvedValueOnce({
      message: "Staff of this site cannot react to its episodes.",
      ok: false,
    });

    const { rateEpisodeAction } = await import("./episode-rating-actions");

    await expect(rateEpisodeAction(null, form())).resolves.toEqual({
      message: "Staff of this site cannot react to its episodes.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("a request from another origin", () => {
  it("is refused before anything is sent", async () => {
    mockAssertSameOrigin.mockRejectedValueOnce(
      new Error("cross-origin request")
    );
    mockRateEpisode.mockResolvedValueOnce({
      mode: "single",
      ok: true,
      ratingCount: 1n,
      score: 5,
    });

    const { rateEpisodeAction } = await import("./episode-rating-actions");

    await expect(rateEpisodeAction(null, form())).rejects.toThrow(
      "cross-origin request"
    );
    expect(mockRequirePublicSession).not.toHaveBeenCalled();
    expect(mockRateEpisode).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});
