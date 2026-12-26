import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  endedSessionError,
  runRealSessionReauthOnce,
} from "#lib/auth-session.testing";

const { mockAssertSameOrigin, mockRateEpisode, mockRedirect, mockUpdateTag } =
  vi.hoisted(() => ({
    mockAssertSameOrigin: vi.fn(),
    mockRateEpisode: vi.fn(),
    mockRedirect: vi.fn((path: string) => {
      throw new Error(`NEXT_REDIRECT:${path}`);
    }),
    mockUpdateTag: vi.fn(),
  }));

const mockWithPublicSessionReauth = await vi.hoisted(async () => {
  const { createSessionReauthMock } = await import("#lib/auth-session.testing");

  return createSessionReauthMock();
});

vi.mock("next/cache", () => ({ updateTag: mockUpdateTag }));

vi.mock("next/headers", () => ({ cookies: () => ({ get: vi.fn() }) }));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

vi.mock("./auth-session", () => ({
  withPublicSessionReauth: mockWithPublicSessionReauth,
}));

vi.mock("./csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("./episode-rating", async () => {
  const { MAX_EPISODE_REACTION_SCORE } = await import("./episode-rating-state");

  return {
    MAX_EPISODE_REACTION_SCORE,
    episodeRatingsCacheTag: (tenantId: string) =>
      `tenant:${tenantId}:episode-ratings`,
    rateEpisode: mockRateEpisode,
  };
});

vi.mock("./session", () => ({
  resolveAccessToken: () => Promise.resolve("access-token"),
}));

vi.mock("./tenant", () => ({ getTenantDefaultLocale: () => "en" }));

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const episodeId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const returnTo = "/series/SeriesAAAAA1/episodes/EP01";

const form = (values: Record<string, string> = {}): FormData => {
  const data = new FormData();

  for (const [name, value] of Object.entries({
    episodeId,
    locale: "en",
    presses: "1",
    returnTo,
    seriesPublicId: "SeriesAAAAA1",
    tenantId,
    ...values,
  })) {
    data.set(name, value);
  }

  return data;
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("rateEpisodeAction", () => {
  it("records the presses and clears the reader's reaction and the rated series' reads, not every series of the tenant", async () => {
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

    expect(mockWithPublicSessionReauth).toHaveBeenCalledWith(
      "en",
      returnTo,
      expect.any(Function),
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
      [`tenant:${tenantId}:series:SeriesAAAAA1`],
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
    ["a malformed series public id", { seriesPublicId: "../settings" }],
    ["a tenant id that is not one", { tenantId: "not-a-tenant" }],
  ])(
    "refuses %s without asking for a session or reaching the API",
    async (_label, override) => {
      const { rateEpisodeAction } = await import("./episode-rating-actions");

      await expect(rateEpisodeAction(null, form(override))).resolves.toEqual({
        message: "Please check the information you entered.",
        ok: false,
      });
      expect(mockWithPublicSessionReauth).not.toHaveBeenCalled();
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
    mockWithPublicSessionReauth.mockRejectedValueOnce(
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
    mockRateEpisode.mockResolvedValue({
      mode: "single",
      ok: true,
      ratingCount: 1n,
      score: 5,
    });

    const { rateEpisodeAction } = await import("./episode-rating-actions");

    await expect(rateEpisodeAction(null, form())).rejects.toThrow(
      "cross-origin request"
    );
    expect(mockWithPublicSessionReauth).not.toHaveBeenCalled();
    expect(mockRateEpisode).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("a session the API turns away", () => {
  it("sends the reader to sign in and back to the episode", async () => {
    mockRateEpisode.mockRejectedValueOnce(endedSessionError());
    await runRealSessionReauthOnce(mockWithPublicSessionReauth);

    const { rateEpisodeAction } = await import("./episode-rating-actions");

    await expect(rateEpisodeAction(null, form())).rejects.toThrow(
      "NEXT_REDIRECT:/login?returnTo=%2Fseries%2FSeriesAAAAA1%2Fepisodes%2FEP01&reason=session_revoked"
    );
    expect(mockWithPublicSessionReauth).toHaveBeenCalledExactlyOnceWith(
      "en",
      returnTo,
      expect.any(Function),
      tenantId
    );
  });
});
