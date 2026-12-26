import { Code, ConnectError } from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockCacheLife, mockCacheTag, mockListPublishedTags } = vi.hoisted(
  () => ({
    mockCacheLife: vi.fn(),
    mockCacheTag: vi.fn(),
    mockListPublishedTags: vi.fn(),
  })
);

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

vi.mock("./public-api", () => ({
  publicApiClient: {
    catalog: {
      listPublishedTags: mockListPublishedTags,
    },
  },
}));

describe("listTagSuggestions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("follows the cursor and keeps the names the tenant's series carry", async () => {
    mockListPublishedTags
      .mockResolvedValueOnce({
        nextToken: "page-2",
        tags: [
          { name: "seaside", slug: "seaside" },
          { name: " ", slug: "" },
        ],
      })
      .mockResolvedValueOnce({
        nextToken: "",
        tags: [{ name: "letterpress", slug: "letterpress" }],
      });

    const { listTagSuggestions } = await import("./tag");
    const result = await listTagSuggestions("TENANT001", "en");

    expect(result).toEqual({
      ok: true,
      tagNames: ["seaside", "letterpress"],
    });
    expect(mockListPublishedTags).toHaveBeenCalledTimes(2);
  });

  // A series save in the console clears the first tag and `publira server`
  // drops the second, so a tag coined on one series is offered on the next.
  it("files the suggestions under the series list's tags", async () => {
    mockListPublishedTags.mockResolvedValue({ nextToken: "", tags: [] });

    const { listTagSuggestions } = await import("./tag");
    await listTagSuggestions("TENANT001", "en");

    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT001:console-series"
    );
    expect(mockCacheTag).toHaveBeenCalledWith("tenant:TENANT001:series:list");
  });

  // The read cannot rethrow — a `"use cache"` fill that throws fails the whole
  // request — so it reports the failure and keeps the entry out of the cache.
  it("reports a failed read instead of throwing, and does not cache it", async () => {
    mockListPublishedTags.mockRejectedValue(
      new ConnectError("unavailable", Code.Unavailable)
    );

    const { listTagSuggestions } = await import("./tag");
    const result = await listTagSuggestions("TENANT001", "en");

    expect(result.ok).toBe(false);
    expect(result.tagNames).toEqual([]);
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("throws an error it cannot classify only outside the cache scope", async () => {
    mockListPublishedTags.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    const { listTagSuggestions } = await import("./tag");

    await expect(listTagSuggestions("TENANT001", "en")).rejects.toThrow(Error);
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });
});
