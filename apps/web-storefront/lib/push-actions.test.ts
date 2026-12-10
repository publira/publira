import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PushDeviceResult } from "./push";

const {
  mockAssertSameOrigin,
  mockRegisterWebPushDevice,
  mockRequirePublicSession,
  mockUnregisterWebPushDevice,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockRegisterWebPushDevice: vi.fn(),
  mockRequirePublicSession: vi.fn(),
  mockUnregisterWebPushDevice: vi.fn(),
}));

vi.mock("./push", () => ({
  registerWebPushDevice: mockRegisterWebPushDevice,
  unregisterWebPushDevice: mockUnregisterWebPushDevice,
}));

vi.mock("./auth-session", () => ({
  requirePublicSession: mockRequirePublicSession,
  withPublicSessionReauth: <Result>(
    _locale: string,
    _returnTo: string,
    run: () => Promise<Result>
  ) => run(),
}));

vi.mock("./csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const endpoint = "https://push.test/subscriptions/abc";

const subscriptionInput = {
  auth: "auth-key",
  locale: "en",
  p256dh: "p256dh-key",
  endpoint,
  tenantId,
};

beforeEach(() => {
  vi.clearAllMocks();
  mockRequirePublicSession.mockResolvedValue("session-token");
});

describe("registerBrowserPushAction", () => {
  it("passes the validated subscription on, without the tenant and locale in it", async () => {
    mockRegisterWebPushDevice.mockResolvedValue({ ok: true });

    const { registerBrowserPushAction } = await import("./push-actions");

    await expect(registerBrowserPushAction(subscriptionInput)).resolves.toEqual(
      { ok: true }
    );

    expect(mockAssertSameOrigin).toHaveBeenCalled();
    expect(mockRegisterWebPushDevice).toHaveBeenCalledWith({
      locale: "en",
      subscription: {
        endpoint,
        auth: "auth-key",
        p256dh: "p256dh-key",
      },
      tenantId,
    });
  });

  it.each([
    ["an endpoint that is not HTTPS", { endpoint: "http://push.test/abc" }],
    ["an endpoint that is not a URL", { endpoint: "push.test/abc" }],
    ["an empty key", { p256dh: "" }],
    ["a tenant id that is not one", { tenantId: "not-a-tenant" }],
  ])("refuses %s without reaching the API", async (_label, override) => {
    const { registerBrowserPushAction } = await import("./push-actions");

    const result = await registerBrowserPushAction({
      ...subscriptionInput,
      ...override,
    });

    expect(result.ok).toBe(false);
    expect(mockRegisterWebPushDevice).not.toHaveBeenCalled();
  });

  it("throws on a locale this site does not serve, having nothing to answer in", async () => {
    const { registerBrowserPushAction } = await import("./push-actions");

    await expect(
      registerBrowserPushAction({ ...subscriptionInput, locale: "de" })
    ).rejects.toThrow();
  });

  it.each<[string, unknown]>([
    ["null", null],
    ["a string", "not an object"],
    ["nothing at all", undefined],
  ])(
    "refuses a body that is %s the way it refuses a bad field, not with a TypeError",
    async (_label, body) => {
      // The parameter type describes this app's own call sites; anything that
      // can POST to the endpoint decides what actually arrives.
      const { registerBrowserPushAction } = await import("./push-actions");

      await expect(
        registerBrowserPushAction(
          // SAFETY: deliberately not the declared input — the body under test
          // is one no call site of this app sends.
          body as Parameters<typeof registerBrowserPushAction>[0]
        )
      ).rejects.toThrow(/locale/u);
      expect(mockRegisterWebPushDevice).not.toHaveBeenCalled();
    }
  );
});

describe("unregisterBrowserPushAction", () => {
  it("unregisters without requiring a session, so signing out is never stranded", async () => {
    mockUnregisterWebPushDevice.mockResolvedValue({ ok: true });

    const { unregisterBrowserPushAction } = await import("./push-actions");

    await expect(
      unregisterBrowserPushAction({ endpoint, tenantId, locale: "en" })
    ).resolves.toEqual({ ok: true });

    expect(mockRequirePublicSession).not.toHaveBeenCalled();
    expect(mockUnregisterWebPushDevice).toHaveBeenCalledWith({
      endpoint,
      tenantId,
      locale: "en",
    });
  });

  it("refuses an endpoint no push service could have issued", async () => {
    const { unregisterBrowserPushAction } = await import("./push-actions");

    const result = await unregisterBrowserPushAction({
      endpoint: "ftp://push.test/abc",
      locale: "en",
      tenantId,
    });

    expect(result.ok).toBe(false);
    expect(mockUnregisterWebPushDevice).not.toHaveBeenCalled();
  });
});

describe("a request from another origin", () => {
  it.each<[string, () => Promise<PushDeviceResult>]>([
    [
      "registerBrowserPushAction",
      async () => {
        const { registerBrowserPushAction } = await import("./push-actions");

        return registerBrowserPushAction(subscriptionInput);
      },
    ],
    [
      "unregisterBrowserPushAction",
      async () => {
        const { unregisterBrowserPushAction } = await import("./push-actions");

        return unregisterBrowserPushAction({
          endpoint,
          tenantId,
          locale: "en",
        });
      },
    ],
  ])("%s is refused before anything is sent", async (_name, run) => {
    mockAssertSameOrigin.mockRejectedValueOnce(
      new Error("cross-origin request")
    );
    mockRegisterWebPushDevice.mockResolvedValue({ ok: true });
    mockUnregisterWebPushDevice.mockResolvedValue({ ok: true });

    await expect(run()).rejects.toThrow("cross-origin request");
    expect(mockRequirePublicSession).not.toHaveBeenCalled();
    expect(mockRegisterWebPushDevice).not.toHaveBeenCalled();
    expect(mockUnregisterWebPushDevice).not.toHaveBeenCalled();
  });
});
