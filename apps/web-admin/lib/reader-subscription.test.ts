import {
  InAppPurchaseStore,
  SubscriptionStatus,
} from "@publira/api-client/admin/types";
import { Code, ConnectError } from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { listReaderSubscriptions } from "./reader-subscription";

const { mockCacheTag, mockGetAccessToken, mockListReaderSubscriptions } =
  vi.hoisted(() => ({
    mockCacheTag: vi.fn(),
    mockGetAccessToken: vi.fn(),
    mockListReaderSubscriptions: vi.fn(),
  }));

vi.mock("next/cache", () => ({ cacheLife: vi.fn(), cacheTag: mockCacheTag }));

vi.mock("./session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("./admin-page-session", () => ({ verifyAdminPageSession: vi.fn() }));

vi.mock("./api-client", () => ({
  apiClient: {
    users: { listReaderSubscriptions: mockListReaderSubscriptions },
  },
  withSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
}));

const READER_ID = "018f0e6a-5000-7000-8000-000000000009";

const subscription = {
  cancelAtPeriodEnd: false,
  createdAt: "2026-05-01T00:00:00Z",
  currentPeriodEnd: "2026-06-01T00:00:00Z",
  endedAt: "",
  id: "018f0e6a-5000-7000-8000-000000000301",
  inAppPurchaseStore: InAppPurchaseStore.UNSPECIFIED,
  planId: "018f0e6a-5000-7000-8000-000000000401",
  planName: "All-access pass",
  provider: "stripe",
  providerSubscriptionId: "sub_1",
  status: SubscriptionStatus.ACTIVE,
  test: false,
};

describe("listReaderSubscriptions", () => {
  beforeEach(() => {
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("asks for the reader by primary key and maps one page", async () => {
    mockListReaderSubscriptions.mockResolvedValue({
      nextToken: "next-token",
      previousToken: "",
      subscriptions: [
        subscription,
        {
          ...subscription,
          endedAt: "2026-04-01T00:00:00Z",
          inAppPurchaseStore: InAppPurchaseStore.APP_STORE,
          provider: "",
          providerSubscriptionId: "2000000500000001",
          status: SubscriptionStatus.CANCELED,
          test: true,
        },
      ],
    });

    const result = await listReaderSubscriptions("TENANT001", "en", READER_ID, {
      limit: 20,
      token: "current-token",
    });

    expect(mockListReaderSubscriptions).toHaveBeenCalledWith(
      {
        limit: 20,
        readerId: READER_ID,
        tenant: { tenantId: "TENANT001" },
        token: "current-token",
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toMatchObject({
      nextToken: "next-token",
      ok: true,
      previousToken: "",
      subscriptions: [
        {
          currentPeriodEnd: "2026-06-01T00:00:00Z",
          planId: "018f0e6a-5000-7000-8000-000000000401",
          provider: "stripe",
          status: "active",
          store: "",
          test: false,
        },
        {
          endedAt: "2026-04-01T00:00:00Z",
          provider: "",
          providerSubscriptionId: "2000000500000001",
          status: "canceled",
          store: "app_store",
          test: true,
        },
      ],
    });
    // A renamed plan clears this tag, and each subscription carries the name.
    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT001:subscription-plans"
    );
  });

  it("leaves a status it has no name for blank", async () => {
    mockListReaderSubscriptions.mockResolvedValue({
      nextToken: "",
      previousToken: "",
      subscriptions: [{ ...subscription, status: 99 }],
    });

    const result = await listReaderSubscriptions("TENANT001", "en", READER_ID);

    expect(result.subscriptions[0]?.status).toBe("");
  });

  it.each([Code.Unavailable, Code.Unimplemented])(
    "reports a read the API could not answer (%s) as a message",
    async (code) => {
      mockListReaderSubscriptions.mockRejectedValue(
        new ConnectError("failed", code)
      );

      expect(
        await listReaderSubscriptions("TENANT001", "en", READER_ID)
      ).toMatchObject({
        message: expect.stringMatching(/./u),
        ok: false,
        requiresSignIn: false,
        subscriptions: [],
      });
    }
  );

  it("throws on an error nobody classified", async () => {
    mockListReaderSubscriptions.mockRejectedValue(
      new ConnectError("broken", Code.Internal)
    );

    await expect(
      listReaderSubscriptions("TENANT001", "en", READER_ID)
    ).rejects.toThrow();
  });

  it("asks for a sign-in instead of reading without a session", async () => {
    mockGetAccessToken.mockResolvedValue("");

    expect(
      await listReaderSubscriptions("TENANT001", "en", READER_ID)
    ).toMatchObject({ ok: false, requiresSignIn: true });
    expect(mockListReaderSubscriptions).not.toHaveBeenCalled();
  });
});
