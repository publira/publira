import { IdentityProvider } from "@publira/api-client/admin/auth";
import { Code, ConnectError } from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getSignInClients, getSignInOptions } from "./sign-in-providers";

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

/** What a failed read answers. */
const PASSWORD_ONLY = { clients: [], passwordSignInDisabled: false };

beforeEach(() => {
  vi.clearAllMocks();
});

describe("getSignInOptions", () => {
  it("lists the providers the tenant has a client for, and says the password sign-in is off", async () => {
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
      passwordSignInDisabled: true,
    });

    await expect(getSignInOptions("TENANT001")).resolves.toEqual({
      clients: [{ clientId: "google-id", directoryId: "", provider: "google" }],
      passwordSignInDisabled: true,
    });
    expect(mockCacheLife).toHaveBeenCalledWith("minutes");
    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT001:console-sign-in-providers"
    );
  });

  it("offers the password alone, without a log line, on a server that has no providers", async () => {
    const warn = vi.spyOn(console, "warn").mockReturnValue();
    mockListSignInProviders.mockRejectedValueOnce(
      new ConnectError("unknown method", Code.Unimplemented)
    );

    await expect(getSignInOptions("TENANT001")).resolves.toEqual(PASSWORD_ONLY);
    expect(warn).not.toHaveBeenCalled();
  });

  it("offers the password alone while the API is down, and does not remember it", async () => {
    vi.spyOn(console, "warn").mockReturnValue();
    mockListSignInProviders.mockRejectedValueOnce(
      new ConnectError("down", Code.Unavailable)
    );

    await expect(getSignInOptions("TENANT001")).resolves.toEqual(PASSWORD_ONLY);
    expect(mockCacheLife).toHaveBeenLastCalledWith(
      expect.objectContaining({ revalidate: 0 })
    );
  });
});

describe("getSignInClients", () => {
  it("answers the clients alone", async () => {
    mockListSignInProviders.mockResolvedValueOnce({
      passwordSignInDisabled: false,
      providers: [
        {
          clientId: "microsoft-id",
          directoryId: "directory-id",
          provider: IdentityProvider.MICROSOFT,
        },
      ],
    });

    await expect(getSignInClients("TENANT001")).resolves.toEqual([
      {
        clientId: "microsoft-id",
        directoryId: "directory-id",
        provider: "microsoft",
      },
    ]);
  });
});
