import { Code, ConnectError } from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockAssertSameOrigin,
  mockResolveAccessToken,
  mockUpdateViewerPreferences,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockResolveAccessToken: vi.fn(),
  mockUpdateViewerPreferences: vi.fn(),
}));

vi.mock("#lib/api-client", () => ({
  apiClient: {
    auth: { updateViewerPreferences: mockUpdateViewerPreferences },
  },
  buildSessionHeaders: (accessToken: string) => ({
    headers: { Authorization: `Bearer ${accessToken}` },
  }),
}));

vi.mock("#lib/session", () => ({
  resolveAccessToken: mockResolveAccessToken,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
  mockResolveAccessToken.mockResolvedValue("session-token");
  mockUpdateViewerPreferences.mockResolvedValue({});
});

describe("saveWideViewerAction", () => {
  it.each([true, false])(
    "stores the reader's choice of %s against their account",
    async (wideViewerEnabled) => {
      const { saveWideViewerAction } = await import("./wide-viewer-action");

      await expect(
        saveWideViewerAction(tenantId, wideViewerEnabled)
      ).resolves.toBeUndefined();
      expect(mockUpdateViewerPreferences).toHaveBeenCalledWith(
        { tenant: { tenantId }, wideViewerEnabled },
        { headers: { Authorization: "Bearer session-token" } }
      );
    }
  );

  it("stores nothing for a guest", async () => {
    mockResolveAccessToken.mockResolvedValueOnce("");

    const { saveWideViewerAction } = await import("./wide-viewer-action");

    await expect(saveWideViewerAction(tenantId, true)).resolves.toBeUndefined();
    expect(mockUpdateViewerPreferences).not.toHaveBeenCalled();
  });

  it("stores nothing for a call that names no tenant", async () => {
    const { saveWideViewerAction } = await import("./wide-viewer-action");

    await expect(saveWideViewerAction("tenant", true)).resolves.toBeUndefined();
    expect(mockResolveAccessToken).not.toHaveBeenCalled();
    expect(mockUpdateViewerPreferences).not.toHaveBeenCalled();
  });

  it.each<[string, unknown]>([
    ["the string true", "true"],
    ["the number 1", 1],
    ["null", null],
  ])("stores nothing for a choice of %s", async (_label, wideViewerEnabled) => {
    const { saveWideViewerAction } = await import("./wide-viewer-action");

    await expect(
      saveWideViewerAction(
        tenantId,
        // SAFETY: deliberately not the declared input — the value under test
        // is one no call site of this app sends.
        wideViewerEnabled as boolean
      )
    ).resolves.toBeUndefined();
    expect(mockUpdateViewerPreferences).not.toHaveBeenCalled();
  });

  it("ends quietly when the API refuses the choice", async () => {
    mockUpdateViewerPreferences.mockRejectedValueOnce(
      new ConnectError("expired", Code.Unauthenticated)
    );

    const { saveWideViewerAction } = await import("./wide-viewer-action");

    await expect(saveWideViewerAction(tenantId, true)).resolves.toBeUndefined();
  });

  it("lets a failure nothing classifies reach the error boundary", async () => {
    mockUpdateViewerPreferences.mockRejectedValueOnce(
      new ConnectError("bug", Code.Internal)
    );

    const { saveWideViewerAction } = await import("./wide-viewer-action");

    await expect(saveWideViewerAction(tenantId, true)).rejects.toThrow("bug");
  });
});

describe("a request from another origin", () => {
  it("is refused before anything is sent", async () => {
    mockAssertSameOrigin.mockRejectedValueOnce(
      new Error("cross-origin request")
    );

    const { saveWideViewerAction } = await import("./wide-viewer-action");

    await expect(saveWideViewerAction(tenantId, true)).rejects.toThrow(
      "cross-origin request"
    );
    expect(mockResolveAccessToken).not.toHaveBeenCalled();
    expect(mockUpdateViewerPreferences).not.toHaveBeenCalled();
  });
});
