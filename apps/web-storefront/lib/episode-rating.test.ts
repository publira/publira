import {
  Code,
  ConnectError,
  ErrorInfoSchema,
} from "@publira/api-client/errors";
import { EpisodeRatingMode } from "@publira/api-client/public/catalog";
import { ClientSurface } from "@publira/api-client/public/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  applyReactionPress,
  episodeRatingsCacheTag,
  getMyEpisodeRating,
  rateEpisode,
  reactionFillRatio,
  toEpisodeReactionMode,
} from "./episode-rating";

const {
  mockCacheLife,
  mockCacheTag,
  mockGetMyEpisodeRating,
  mockRateEpisode,
  mockResolveAccessToken,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockGetMyEpisodeRating: vi.fn(),
  mockRateEpisode: vi.fn(),
  mockResolveAccessToken: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

vi.mock("./api-client", () => ({
  apiClient: {
    rating: {
      getMyEpisodeRating: mockGetMyEpisodeRating,
      rateEpisode: mockRateEpisode,
    },
  },
  buildSessionHeaders: (accessToken: string) => ({
    headers: { Authorization: `Bearer ${accessToken}` },
  }),
}));

vi.mock("./session", () => ({
  resolveAccessToken: mockResolveAccessToken,
}));

const refusal = (message: string, reason: string) =>
  new ConnectError(message, Code.PermissionDenied, undefined, [
    { desc: ErrorInfoSchema, value: { domain: "publira", reason } },
  ]);

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const episodeId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

describe("toEpisodeReactionMode", () => {
  it("maps the multiple enum onto the five-press control", () => {
    expect(toEpisodeReactionMode(EpisodeRatingMode.MULTIPLE)).toBe("multiple");
  });

  it("treats single and unspecified as one press", () => {
    expect(toEpisodeReactionMode(EpisodeRatingMode.SINGLE)).toBe("single");
    expect(toEpisodeReactionMode(EpisodeRatingMode.UNSPECIFIED)).toBe("single");
    expect(toEpisodeReactionMode()).toBe("single");
  });
});

describe("applyReactionPress", () => {
  it("fills the control and counts the reader once in single mode", () => {
    expect(applyReactionPress({ ratingCount: 3n, score: 0 }, "single")).toEqual(
      {
        ratingCount: 4n,
        score: 5,
      }
    );
  });

  it("leaves a second press in single mode unchanged", () => {
    expect(applyReactionPress({ ratingCount: 4n, score: 5 }, "single")).toEqual(
      {
        ratingCount: 4n,
        score: 5,
      }
    );
  });

  it("raises the score one step at a time in multiple mode", () => {
    expect(
      applyReactionPress({ ratingCount: 3n, score: 0 }, "multiple")
    ).toEqual({ ratingCount: 4n, score: 1 });
    expect(
      applyReactionPress({ ratingCount: 4n, score: 1 }, "multiple")
    ).toEqual({ ratingCount: 4n, score: 2 });
  });

  it("counts the reader once across five presses in multiple mode", () => {
    let state = { ratingCount: 10n, score: 0 };

    for (let i = 0; i < 5; i += 1) {
      state = applyReactionPress(state, "multiple");
    }

    expect(state).toEqual({ ratingCount: 11n, score: 5 });
    expect(applyReactionPress(state, "multiple")).toEqual(state);
  });
});

describe("reactionFillRatio", () => {
  it("fills the whole heart after one press in single mode", () => {
    expect(reactionFillRatio(0, "single")).toBe(0);
    expect(reactionFillRatio(5, "single")).toBe(1);
  });

  it("fills the heart by how far the reader has taken it in multiple mode", () => {
    expect(reactionFillRatio(0, "multiple")).toBe(0);
    expect(reactionFillRatio(2, "multiple")).toBeCloseTo(0.4);
    expect(reactionFillRatio(5, "multiple")).toBe(1);
  });
});

describe("getMyEpisodeRating", () => {
  beforeEach(() => {
    mockResolveAccessToken.mockResolvedValue("session-token");
  });

  it("skips the RPC for a guest and reports them as signed out", async () => {
    mockResolveAccessToken.mockResolvedValueOnce("");

    const result = await getMyEpisodeRating(tenantId, episodeId, "en");

    expect(result).toEqual({
      mode: "single",
      ok: true,
      ratingCount: 0n,
      readerCredited: false,
      readerIsStaff: false,
      score: 0,
      signedIn: false,
    });
    expect(mockGetMyEpisodeRating).not.toHaveBeenCalled();
  });

  it("returns the member's score, the headcount, and the press mode", async () => {
    mockGetMyEpisodeRating.mockResolvedValueOnce({
      mode: EpisodeRatingMode.MULTIPLE,
      ratingCount: 12n,
      readerCredited: false,
      readerIsStaff: false,
      score: 3,
    });

    const result = await getMyEpisodeRating(tenantId, episodeId, "en");

    expect(mockGetMyEpisodeRating).toHaveBeenCalledWith(
      {
        episodeId,
        surface: ClientSurface.WEB,
        tenant: { tenantId },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toEqual({
      mode: "multiple",
      ok: true,
      ratingCount: 12n,
      readerCredited: false,
      readerIsStaff: false,
      score: 3,
      signedIn: true,
    });
    // The mobile app rates without this storefront, so a browser asks again
    // once its copy is a minute old.
    expect(mockCacheLife).toHaveBeenCalledExactlyOnceWith({ stale: 60 });
    expect(mockCacheTag).toHaveBeenCalledExactlyOnceWith(
      episodeRatingsCacheTag(tenantId)
    );
  });

  it("reports a reader credited on the episode so the control is withheld", async () => {
    mockGetMyEpisodeRating.mockResolvedValueOnce({
      mode: EpisodeRatingMode.SINGLE,
      ratingCount: 3n,
      readerCredited: true,
      score: 0,
    });

    const result = await getMyEpisodeRating(tenantId, episodeId, "en");

    expect(result).toEqual({
      mode: "single",
      ok: true,
      ratingCount: 3n,
      readerCredited: true,
      readerIsStaff: false,
      score: 0,
      signedIn: true,
    });
  });

  it("reports a reader who holds a staff role so the control gives way to a notice", async () => {
    mockGetMyEpisodeRating.mockResolvedValueOnce({
      mode: EpisodeRatingMode.SINGLE,
      ratingCount: 3n,
      readerIsStaff: true,
      score: 0,
    });

    const result = await getMyEpisodeRating(tenantId, episodeId, "en");

    expect(result).toEqual({
      mode: "single",
      ok: true,
      ratingCount: 3n,
      readerCredited: false,
      readerIsStaff: true,
      score: 0,
      signedIn: true,
    });
  });

  it("treats an expired session as signed out so the page stays public", async () => {
    mockGetMyEpisodeRating.mockRejectedValueOnce(
      new ConnectError("expired", Code.Unauthenticated)
    );

    const result = await getMyEpisodeRating(tenantId, episodeId, "en");

    expect(result).toEqual({
      mode: "single",
      ok: true,
      ratingCount: 0n,
      readerCredited: false,
      readerIsStaff: false,
      score: 0,
      signedIn: false,
    });
  });

  it("uses the shared not-found wording when the episode is missing", async () => {
    mockGetMyEpisodeRating.mockRejectedValueOnce(
      new ConnectError("missing", Code.NotFound)
    );

    const result = await getMyEpisodeRating(tenantId, "MISSING01", "en");

    expect(result).toEqual({
      message:
        "The requested item could not be found. Go back and open it from the list.",
      ok: false,
    });
  });
});

describe("rateEpisode", () => {
  beforeEach(() => {
    mockResolveAccessToken.mockResolvedValue("session-token");
  });

  it("returns the score and headcount after a press", async () => {
    mockRateEpisode.mockResolvedValueOnce({
      mode: EpisodeRatingMode.SINGLE,
      ratingCount: 4n,
      score: 5,
    });

    await expect(
      rateEpisode({
        episodeId,
        tenantId,
        locale: "en",
        presses: 1,
      })
    ).resolves.toEqual({
      mode: "single",
      ok: true,
      ratingCount: 4n,
      score: 5,
    });
    expect(mockRateEpisode).toHaveBeenCalledWith(
      {
        episodeId,
        presses: 1,
        surface: ClientSurface.WEB,
        tenant: { tenantId },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("says why a press on the reader's own episode was refused", async () => {
    mockRateEpisode.mockRejectedValueOnce(
      refusal(
        "the reader is credited on this episode",
        "READER_CREDITED_ON_EPISODE"
      )
    );

    await expect(
      rateEpisode({
        episodeId,
        tenantId,
        locale: "en",
        presses: 1,
      })
    ).resolves.toEqual({
      message:
        "You cannot react to an episode you are credited on as its author.",
      ok: false,
    });
  });

  it("says why a press from a member of the tenant's staff was refused", async () => {
    mockRateEpisode.mockRejectedValueOnce(
      refusal("the reader holds a staff role", "READER_IS_TENANT_STAFF")
    );

    await expect(
      rateEpisode({
        episodeId,
        tenantId,
        locale: "en",
        presses: 1,
      })
    ).resolves.toEqual({
      message:
        "You cannot react to episodes while you hold a staff role, so your reading does not count toward the ratings readers see.",
      ok: false,
    });
  });

  it("keeps the shared wording for any other refusal", async () => {
    mockRateEpisode.mockRejectedValueOnce(
      new ConnectError("forbidden", Code.PermissionDenied)
    );

    await expect(
      rateEpisode({
        episodeId,
        tenantId,
        locale: "en",
        presses: 1,
      })
    ).resolves.toEqual({
      message:
        "You do not have permission to perform this action. Go back or use an account that does.",
      ok: false,
    });
  });

  it("rethrows unauthenticated so the Action can send the reader to login", async () => {
    mockRateEpisode.mockRejectedValueOnce(
      new ConnectError("expired", Code.Unauthenticated)
    );

    await expect(
      rateEpisode({
        episodeId,
        tenantId,
        locale: "en",
        presses: 1,
      })
    ).rejects.toBeInstanceOf(ConnectError);
  });
});
