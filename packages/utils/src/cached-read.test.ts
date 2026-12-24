import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  cachedReadFailure,
  dropFailedCacheEntry,
  settleCachedRead,
} from "./cached-read";

const { mockCacheLife } = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
}));

describe("dropFailedCacheEntry", () => {
  beforeEach(() => {
    mockCacheLife.mockReset();
  });

  it("sets a cacheLife that makes the entry unstorable", () => {
    dropFailedCacheEntry();

    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("throws where the entry could not be dropped, such as outside a cache scope", () => {
    mockCacheLife.mockImplementationOnce(() => {
      throw new Error("outside a cache scope");
    });

    expect(() => dropFailedCacheEntry()).toThrow("outside a cache scope");
  });
});

describe("cachedReadFailure", () => {
  beforeEach(() => {
    mockCacheLife.mockReset();
  });

  it("returns a failure with a message and drops the entry", () => {
    expect(cachedReadFailure("Could not load the data.")).toEqual({
      message: "Could not load the data.",
      ok: false,
    });
    expect(mockCacheLife).toHaveBeenCalledTimes(1);
  });
});

describe("settleCachedRead", () => {
  it("returns a result without the verdict", () => {
    expect(settleCachedRead({ ok: true, unexpected: false, value: 1 })).toEqual(
      { ok: true, value: 1 }
    );
  });

  it("returns a failure the screen has copy for", () => {
    expect(settleCachedRead({ message: "Could not load.", ok: false })).toEqual(
      { message: "Could not load.", ok: false }
    );
  });

  it("throws an unexpected failure with its message", () => {
    expect(() =>
      settleCachedRead({
        message: "Could not load.",
        ok: false,
        unexpected: true,
      })
    ).toThrow("Could not load.");
  });
});
