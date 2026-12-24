import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  endedSessionError,
  runRealSessionReauthOnce,
} from "#lib/auth-session.testing";

import type { PushDeviceResult } from "./push";

const {
  mockAssertSameOrigin,
  mockRedirect,
  mockRegisterWebPushDevice,
  mockResolveAccessToken,
  mockUnregisterWebPushDevice,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockRedirect: vi.fn((path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  }),
  mockRegisterWebPushDevice: vi.fn(),
  mockResolveAccessToken: vi.fn(),
  mockUnregisterWebPushDevice: vi.fn(),
}));

const mockWithPublicSessionReauth = await vi.hoisted(async () => {
  const { createSessionReauthMock } = await import("#lib/auth-session.testing");

  return createSessionReauthMock();
});

vi.mock("next/headers", () => ({ cookies: () => ({ get: vi.fn() }) }));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

vi.mock("./push", () => ({
  registerWebPushDevice: mockRegisterWebPushDevice,
  unregisterWebPushDevice: mockUnregisterWebPushDevice,
}));

vi.mock("./auth-session", () => ({
  withPublicSessionReauth: mockWithPublicSessionReauth,
}));

vi.mock("./csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("./session", () => ({
  resolveAccessToken: mockResolveAccessToken,
}));

vi.mock("./tenant", () => ({ getTenantDefaultLocale: () => "en" }));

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
  mockResolveAccessToken.mockResolvedValue("access-token");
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

    expect(mockWithPublicSessionReauth).not.toHaveBeenCalled();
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
    expect(mockWithPublicSessionReauth).not.toHaveBeenCalled();
    expect(mockRegisterWebPushDevice).not.toHaveBeenCalled();
    expect(mockUnregisterWebPushDevice).not.toHaveBeenCalled();
  });
});

describe("a session the API turns away", () => {
  it("sends the reader who registers a browser to sign in and back to the notification settings", async () => {
    mockRegisterWebPushDevice.mockRejectedValueOnce(endedSessionError());
    await runRealSessionReauthOnce(mockWithPublicSessionReauth);

    const { registerBrowserPushAction } = await import("./push-actions");

    await expect(registerBrowserPushAction(subscriptionInput)).rejects.toThrow(
      "NEXT_REDIRECT:/login?returnTo=%2Fsettings%2Fnotifications&reason=session_revoked"
    );
    expect(mockWithPublicSessionReauth).toHaveBeenCalledExactlyOnceWith(
      "en",
      "/settings/notifications",
      expect.any(Function),
      tenantId
    );
  });
});

describe("a reader with no session", () => {
  it("is sent to sign in before the browser is registered", async () => {
    mockResolveAccessToken.mockResolvedValue("");
    await runRealSessionReauthOnce(mockWithPublicSessionReauth);

    const { registerBrowserPushAction } = await import("./push-actions");

    await expect(registerBrowserPushAction(subscriptionInput)).rejects.toThrow(
      "NEXT_REDIRECT:/login?returnTo=%2Fsettings%2Fnotifications"
    );
    expect(mockRegisterWebPushDevice).not.toHaveBeenCalled();
  });
});
