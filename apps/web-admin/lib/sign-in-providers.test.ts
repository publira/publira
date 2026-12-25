import { IdentityProvider } from "@publira/api-client/admin/auth";
import { Code, ConnectError } from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getSignInClients } from "./sign-in-providers";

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
  apiClient: { auth: { listSignInProviders: mockListSignInProviders } },
}));

beforeEach(() => {
  vi.clearAllMocks();
});

describe("getSignInClients", () => {
  it("lists the providers the tenant has a client for", async () => {
    mockListSignInProviders.mockResolvedValueOnce({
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

    await expect(getSignInClients("TENANT001")).resolves.toEqual([
      { clientId: "google-id", directoryId: "", provider: "google" },
    ]);
    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT001:console-sign-in-providers"
    );
  });

  it("offers none, without a log line, on a server that has no providers", async () => {
    const warn = vi.spyOn(console, "warn").mockReturnValue();
    mockListSignInProviders.mockRejectedValueOnce(
      new ConnectError("unknown method", Code.Unimplemented)
    );

    await expect(getSignInClients("TENANT001")).resolves.toEqual([]);
    expect(warn).not.toHaveBeenCalled();
  });

  it("offers none while the API is down, and does not remember it", async () => {
    vi.spyOn(console, "warn").mockReturnValue();
    mockListSignInProviders.mockRejectedValueOnce(
      new ConnectError("down", Code.Unavailable)
    );

    await expect(getSignInClients("TENANT001")).resolves.toEqual([]);
    expect(mockCacheLife).toHaveBeenLastCalledWith(
      expect.objectContaining({ revalidate: 0 })
    );
  });
});
