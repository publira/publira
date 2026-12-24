import { describe, expect, it, vi } from "vitest";

import { applyOutsideChangeCacheLife } from "./cached-read";

const { mockCacheLife } = vi.hoisted(() => ({ mockCacheLife: vi.fn() }));

vi.mock("next/cache", () => ({ cacheLife: mockCacheLife }));

describe("applyOutsideChangeCacheLife", () => {
  it("fails when the lifetime cannot be declared", () => {
    mockCacheLife.mockImplementationOnce(() => {
      throw new Error("no cache scope");
    });

    expect(() => applyOutsideChangeCacheLife()).toThrow("no cache scope");
  });
});
