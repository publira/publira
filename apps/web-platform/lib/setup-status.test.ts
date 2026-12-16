import { Code, ConnectError } from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  platformSetupStatusCacheTag,
  readSetupDefaultLocale,
} from "./setup-status";

const {
  mockCacheLife,
  mockCacheTag,
  mockCheckSetupStatus,
  mockDropFailedCacheEntry,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockCheckSetupStatus: vi.fn(),
  mockDropFailedCacheEntry: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

vi.mock("./api-client", () => ({
  apiClient: { setup: { checkSetupStatus: mockCheckSetupStatus } },
}));

vi.mock("@publira/utils/cached-read", () => ({
  dropFailedCacheEntry: mockDropFailedCacheEntry,
}));

describe("readSetupDefaultLocale", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reads the saved default locale under the setup status tag", async () => {
    mockCheckSetupStatus.mockResolvedValueOnce({
      defaultLocale: "ja",
      setupCompleted: true,
    });

    await expect(readSetupDefaultLocale()).resolves.toBe("ja");
    expect(mockCacheTag).toHaveBeenCalledWith(platformSetupStatusCacheTag);
    // publiractl saves the default locale without this console, so a browser
    // asks again once its copy is a minute old.
    expect(mockCacheLife).toHaveBeenCalledExactlyOnceWith({ stale: 60 });
    expect(mockDropFailedCacheEntry).not.toHaveBeenCalled();
  });

  it("answers no locale, and drops the entry, when the status cannot be read", async () => {
    mockCheckSetupStatus.mockRejectedValueOnce(
      new ConnectError("down", Code.Unavailable)
    );

    await expect(readSetupDefaultLocale()).resolves.toBeNull();
    expect(mockDropFailedCacheEntry).toHaveBeenCalledOnce();
  });
});
