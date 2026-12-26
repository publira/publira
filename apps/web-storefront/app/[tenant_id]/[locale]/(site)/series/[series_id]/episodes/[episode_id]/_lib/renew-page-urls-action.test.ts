import { beforeEach, describe, expect, it, vi } from "vitest";

import { renewEpisodePageUrlsAction } from "./renew-page-urls-action";

const { mockRenewEpisodeImageUrls, mockResolveAccessToken } = vi.hoisted(
  () => ({
    mockRenewEpisodeImageUrls: vi.fn(),
    mockResolveAccessToken: vi.fn(),
  })
);

vi.mock("#lib/session", () => ({
  resolveAccessToken: mockResolveAccessToken,
}));

vi.mock("#lib/catalog", () => ({
  renewEpisodeImageUrls: mockRenewEpisodeImageUrls,
}));

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

describe("renewEpisodePageUrlsAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reads the body's URLs again for the reader's session", async () => {
    mockResolveAccessToken.mockResolvedValueOnce("session-token");
    mockRenewEpisodeImageUrls.mockResolvedValueOnce({
      img_1: "/images/episodes/img_1?t=fresh",
    });

    await expect(
      renewEpisodePageUrlsAction(tenantId, "en", "SeriesAAAAA1", "EpisodeAAAA1")
    ).resolves.toEqual({ img_1: "/images/episodes/img_1?t=fresh" });
    expect(mockRenewEpisodeImageUrls).toHaveBeenCalledWith({
      accessToken: "session-token",
      episodePublicId: "EpisodeAAAA1",
      locale: "en",
      seriesPublicId: "SeriesAAAAA1",
      tenantId,
    });
  });

  it("answers no URL for a tenant ID that is not one", async () => {
    await expect(
      renewEpisodePageUrlsAction(
        "TENANT_001",
        "en",
        "SeriesAAAAA1",
        "EpisodeAAAA1"
      )
    ).resolves.toEqual({});
    expect(mockRenewEpisodeImageUrls).not.toHaveBeenCalled();
  });

  it.each([
    ["series", "../settings", "EpisodeAAAA1"],
    ["episode", "SeriesAAAAA1", "../settings"],
  ])(
    "answers no URL for a malformed %s public ID",
    async (_label, seriesPublicId, episodePublicId) => {
      await expect(
        renewEpisodePageUrlsAction(
          tenantId,
          "en",
          seriesPublicId,
          episodePublicId
        )
      ).resolves.toEqual({});
      expect(mockRenewEpisodeImageUrls).not.toHaveBeenCalled();
    }
  );

  it("answers no URL for a locale the site does not serve", async () => {
    await expect(
      renewEpisodePageUrlsAction(tenantId, "xx", "SeriesAAAAA1", "EpisodeAAAA1")
    ).resolves.toEqual({});
    expect(mockRenewEpisodeImageUrls).not.toHaveBeenCalled();
  });
});
