import { Code, ConnectError } from "@publira/api-client/errors";
import { IdentityProvider } from "@publira/api-client/platform/auth";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getSignInOptions } from "./sign-in-providers";

const { mockCacheLife, mockCacheTag, mockListSignInProviders } = vi.hoisted(
  () => ({
    mockCacheLife: vi.fn(),
    mockCacheTag: vi.fn(),
    mockListSignInProviders: vi.fn(),
  })
);

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

vi.mock("./api-client", () => ({
  SHARED_READ_CACHE_LIFE: {},
  apiClient: { auth: { listSignInProviders: mockListSignInProviders } },
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe("getSignInOptions", () => {
  it("lists the providers the platform has a client for, and says whether a password is taken", async () => {
    mockListSignInProviders.mockResolvedValueOnce({
      passwordSignInDisabled: true,
      providers: [
        {
          clientId: "google-id",
          directoryId: "",
          provider: IdentityProvider.GOOGLE,
        },
        {
          clientId: "other-id",
          directoryId: "",
          provider: IdentityProvider.UNSPECIFIED,
        },
      ],
    });

    await expect(getSignInOptions()).resolves.toEqual({
      clients: [{ clientId: "google-id", directoryId: "", provider: "google" }],
      passwordSignInDisabled: true,
    });
    expect(mockCacheTag).toHaveBeenCalledWith("platform:sign-in-providers");
  });

  it("offers the password alone, without a log line, on a server that has no providers", async () => {
    const warn = vi.spyOn(console, "warn").mockReturnValue();
    mockListSignInProviders.mockRejectedValueOnce(
      new ConnectError("unknown method", Code.Unimplemented)
    );

    await expect(getSignInOptions()).resolves.toEqual({
      clients: [],
      passwordSignInDisabled: false,
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it("offers the password alone while the API is down, and does not remember it", async () => {
    vi.spyOn(console, "warn").mockReturnValue();
    mockListSignInProviders.mockRejectedValueOnce(
      new ConnectError("down", Code.Unavailable)
    );

    await expect(getSignInOptions()).resolves.toEqual({
      clients: [],
      passwordSignInDisabled: false,
    });
    expect(mockCacheLife).toHaveBeenLastCalledWith(
      expect.objectContaining({ revalidate: 0 })
    );
  });
});
