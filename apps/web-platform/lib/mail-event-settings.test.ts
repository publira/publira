import { Code, ConnectError } from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as LocaleModule from "./locale";
import { getPlatformMailEventSettings } from "./mail-event-settings";

const {
  mockCacheLife,
  mockCacheTag,
  mockGet,
  mockList,
  mockResolveAccessToken,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockGet: vi.fn(),
  mockList: vi.fn(),
  mockResolveAccessToken: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

vi.mock("./locale", async (importOriginal) => {
  const actual = await importOriginal<typeof LocaleModule>();

  return { ...actual, getLocale: () => Promise.resolve("en") };
});

vi.mock("./reauthentication", () => ({
  rethrowReauthenticationRequiredRpcError: vi.fn(),
}));

vi.mock("./step-up", () => ({ stepUpCallOptions: vi.fn() }));

vi.mock("./api-client", () => ({
  apiClient: {
    mailEventSettings: {
      getPlatformMailEventSettings: mockGet,
      listPlatformMailEventProviders: mockList,
    },
  },
  buildSessionHeaders: (accessToken: string) => ({
    headers: { Authorization: `Bearer ${accessToken}` },
  }),
}));

vi.mock("./session", () => ({ resolveAccessToken: mockResolveAccessToken }));

beforeEach(() => {
  vi.clearAllMocks();
  mockResolveAccessToken.mockResolvedValue("session-token");
  mockList.mockResolvedValue({ providers: [] });
  mockGet.mockResolvedValue({});
});

describe("getPlatformMailEventSettings", () => {
  it("reads the settings and the providers with the operator's token", async () => {
    const field = { configured: true, hint: "ab••••yz", name: "webhook_token" };

    const declared = {
      minLength: 32,
      name: "webhook_token",
      required: true,
      secret: true,
    };

    mockGet.mockResolvedValue({
      settings: {
        enabled: true,
        fields: [field],
        provider: "ses",
        ready: true,
        revision: 3n,
      },
    });
    mockList.mockResolvedValue({
      providers: [
        {
          displayName: "Amazon SES",
          fields: [declared],
          id: "ses",
          webhookPath: "/api/v1/webhook/mail-events/ses",
        },
      ],
    });

    await expect(getPlatformMailEventSettings()).resolves.toEqual({
      ok: true,
      providers: [
        {
          displayName: "Amazon SES",
          fields: [declared],
          id: "ses",
          webhookPath: "/api/v1/webhook/mail-events/ses",
        },
      ],
      settings: {
        enabled: true,
        fields: [field],
        provider: "ses",
        ready: true,
        revision: 3n,
      },
    });
    expect(mockGet).toHaveBeenCalledWith(
      {},
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(mockCacheTag).toHaveBeenCalledWith("platform:mail-event-settings");
  });

  it("reads nothing saved as no provider at revision 0", async () => {
    await expect(getPlatformMailEventSettings()).resolves.toMatchObject({
      ok: true,
      settings: { enabled: false, provider: "", ready: false, revision: 0n },
    });
  });

  it("keeps a failed read out of the cache", async () => {
    mockGet.mockRejectedValue(new ConnectError("", Code.Unavailable));

    await expect(getPlatformMailEventSettings()).resolves.toMatchObject({
      ok: false,
      requiresSignIn: false,
    });
    expect(mockCacheLife).toHaveBeenLastCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("asks for a sign-in without calling the API when there is no session", async () => {
    mockResolveAccessToken.mockResolvedValue("");

    await expect(getPlatformMailEventSettings()).resolves.toMatchObject({
      ok: false,
      requiresSignIn: true,
    });
    expect(mockGet).not.toHaveBeenCalled();
  });
});
