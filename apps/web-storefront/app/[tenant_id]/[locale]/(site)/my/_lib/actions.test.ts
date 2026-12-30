import { Code, ConnectError } from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  endedSessionError,
  runRealSessionReauthOnce,
} from "#lib/auth-session.testing";

const {
  mockAssertSameOrigin,
  mockCreateBillingPortalSession,
  mockRedirect,
  mockRequirePublicSession,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockCreateBillingPortalSession: vi.fn(),
  mockRedirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
  mockRequirePublicSession: vi.fn(),
}));

const mockWithPublicSessionReauth = await vi.hoisted(async () => {
  const { createSessionReauthMock } = await import("#lib/auth-session.testing");

  return createSessionReauthMock();
});

vi.mock("next/headers", () => ({ cookies: () => ({ get: vi.fn() }) }));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

vi.mock("#lib/api-client", () => ({
  apiClient: {
    subscription: {
      createBillingPortalSession: mockCreateBillingPortalSession,
    },
  },
  buildSessionHeaders: (accessToken: string) => ({
    headers: { Authorization: `Bearer ${accessToken}` },
  }),
}));

vi.mock("#lib/auth-session", () => ({
  requirePublicSession: mockRequirePublicSession,
  withPublicSessionReauth: mockWithPublicSessionReauth,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/session", () => ({
  resolveAccessToken: () => Promise.resolve("access-token"),
}));

vi.mock("#lib/tenant", () => ({ getTenantDefaultLocale: () => "en" }));

vi.mock("#lib/tenant-locale-path", () => ({
  tenantLocalePath: (_tenantId: string | null, locale: string, path: string) =>
    Promise.resolve(`/${locale}${path === "/" ? "" : path}`),
}));

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const billingForm = (): FormData => {
  const data = new FormData();
  data.set("locale", "en");
  data.set("tenantId", tenantId);

  return data;
};

beforeEach(() => {
  mockRequirePublicSession.mockResolvedValue("session-token");
});

describe("openBillingPortalAction", () => {
  it("sends the reader to Stripe's billing portal", async () => {
    mockCreateBillingPortalSession.mockResolvedValueOnce({
      url: "https://billing.stripe.test/session",
    });

    const { openBillingPortalAction } = await import("./actions");

    await expect(openBillingPortalAction(billingForm())).rejects.toThrow(
      "NEXT_REDIRECT:https://billing.stripe.test/session"
    );
    expect(mockRequirePublicSession).toHaveBeenCalledWith(
      "en",
      "/my",
      tenantId
    );
    expect(mockCreateBillingPortalSession).toHaveBeenCalledWith(
      { tenant: { tenantId } },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("opens nothing for a form that names no tenant and says so on My Page", async () => {
    const form = billingForm();
    form.delete("tenantId");

    const { openBillingPortalAction } = await import("./actions");

    await expect(openBillingPortalAction(form)).rejects.toThrow(
      new Error("NEXT_REDIRECT:/en/my?billing=error")
    );
    expect(mockCreateBillingPortalSession).not.toHaveBeenCalled();
  });

  it("tells the reader billing cannot be managed here", async () => {
    mockCreateBillingPortalSession.mockRejectedValueOnce(
      new ConnectError("no stripe", Code.FailedPrecondition)
    );

    const { openBillingPortalAction } = await import("./actions");

    await expect(openBillingPortalAction(billingForm())).rejects.toThrow(
      "NEXT_REDIRECT:/en/my?billing=unavailable"
    );
  });

  it("reports a portal that could not be opened", async () => {
    mockCreateBillingPortalSession.mockRejectedValueOnce(
      new ConnectError("down", Code.Unavailable)
    );

    const { openBillingPortalAction } = await import("./actions");

    await expect(openBillingPortalAction(billingForm())).rejects.toThrow(
      "NEXT_REDIRECT:/en/my?billing=error"
    );
  });

  it("reports a portal the server answered no URL for", async () => {
    mockCreateBillingPortalSession.mockResolvedValueOnce({ url: " " });

    const { openBillingPortalAction } = await import("./actions");

    await expect(openBillingPortalAction(billingForm())).rejects.toThrow(
      "NEXT_REDIRECT:/en/my?billing=error"
    );
  });

  it("sends a reader whose session the API rejects to sign in again", async () => {
    mockCreateBillingPortalSession.mockRejectedValueOnce(endedSessionError());
    await runRealSessionReauthOnce(mockWithPublicSessionReauth);

    const { openBillingPortalAction } = await import("./actions");

    await expect(openBillingPortalAction(billingForm())).rejects.toThrow(
      "NEXT_REDIRECT:/login?returnTo=%2Fmy&reason=session_revoked"
    );
  });
});

describe("a request from another origin", () => {
  it("refuses to open the billing portal before anything is sent", async () => {
    mockAssertSameOrigin.mockRejectedValueOnce(
      new Error("cross-origin request")
    );
    mockCreateBillingPortalSession.mockResolvedValueOnce({
      url: "https://billing.stripe.test/session",
    });

    const { openBillingPortalAction } = await import("./actions");

    await expect(openBillingPortalAction(billingForm())).rejects.toThrow(
      "cross-origin request"
    );
    expect(mockRequirePublicSession).not.toHaveBeenCalled();
    expect(mockCreateBillingPortalSession).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});
