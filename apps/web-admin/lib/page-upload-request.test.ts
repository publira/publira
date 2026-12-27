import { NextRequest, NextResponse } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as AdminAuthModule from "#lib/auth";
import { handlePageUpload } from "#lib/page-upload-request";
import type { PageUploadForm } from "#lib/page-upload-request";
import {
  reserveUploadBytes,
  TENANT_UPLOADS_IN_FLIGHT_MAX_BYTES,
} from "#lib/upload-allowance";

const {
  mockAssertSameOrigin,
  mockGetAdminCurrentUser,
  mockResolveTenantRouting,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockGetAdminCurrentUser: vi.fn(),
  mockResolveTenantRouting: vi.fn(),
}));

// The login path for a rejected session reads the session cookie to prove the
// rejection; these requests carry none.
vi.mock("next/headers", () => ({
  cookies: () => Promise.resolve({ get: () => {} }),
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/tenant", () => ({
  SUSPENDED_TENANT: "suspended",
  resolveTenantRouting: mockResolveTenantRouting,
}));

vi.mock("#lib/locale", () => ({ getAdminLocale: () => Promise.resolve("en") }));

vi.mock("#lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof AdminAuthModule>()),
  getAdminCurrentUser: mockGetAdminCurrentUser,
}));

const TENANT_ID = "11111111-1111-4111-8111-111111111111";
const URL = "https://admin.example.test/api/v1/episode-pages";
const REFERER = "https://admin.example.test/series/SERIES001/episodes/EP001";
const MAX_BYTES = 1024;
const TOO_LARGE = "Too large for this route.";

const FORBIDDEN =
  "You do not have permission to perform this action. Go back or use an account that does.";

const UNREADABLE = "Unreadable for this route.";

/** A form as a browser sends it, with the length it declares. */
const formRequest = async (headers: Record<string, string> = {}) => {
  const formData = new FormData();
  formData.set("episode_id", "EP001");

  const encoded = new Request(URL, { body: formData, method: "POST" });
  const body = await encoded.arrayBuffer();

  return new NextRequest(URL, {
    body,
    headers: {
      "content-length": String(body.byteLength),
      "content-type": encoded.headers.get("content-type") ?? "",
      referer: REFERER,
      ...headers,
    },
    method: "POST",
  });
};

const gate = (
  request: NextRequest,
  handle: (form: PageUploadForm) => Promise<NextResponse> = () =>
    Promise.resolve(NextResponse.json({ ok: true }))
) =>
  handlePageUpload(
    request,
    {
      maxBytes: MAX_BYTES,
      tooLarge: () => TOO_LARGE,
      unreadable: () => UNREADABLE,
    },
    handle
  );

/** Whether the tenant's whole share is free, which it is once nothing holds any of it. */
const shareIsFree = () => {
  const release = reserveUploadBytes(
    TENANT_ID,
    TENANT_UPLOADS_IN_FLIGHT_MAX_BYTES
  );

  release?.();

  return release !== null;
};

describe("handlePageUpload", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAssertSameOrigin.mockResolvedValue(undefined);
    mockResolveTenantRouting.mockResolvedValue({
      defaultLocale: "en",
      tenantId: TENANT_ID,
    });
    mockGetAdminCurrentUser.mockResolvedValue({
      ok: true,
      user: { name: "Editor", publicId: "USER0001", role: "tenant_editor" },
    });
  });

  it("hands the form to the route with the tenant and the language it answers in", async () => {
    const request = await formRequest();

    const handle = vi.fn((form: PageUploadForm) =>
      Promise.resolve(
        NextResponse.json({
          episodeId: form.formData.get("episode_id"),
          message: form.t("errors.rpc.forbidden"),
        })
      )
    );

    const response = await gate(request, handle);

    expect(mockAssertSameOrigin).toHaveBeenCalledOnce();
    expect(handle).toHaveBeenCalledWith(
      expect.objectContaining({ locale: "en", tenantId: TENANT_ID })
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      episodeId: "EP001",
      message: FORBIDDEN,
    });
    expect(shareIsFree()).toBe(true);
  });

  it("lets a request from another site fail before anything else is read", async () => {
    mockAssertSameOrigin.mockRejectedValueOnce(new Error("forbidden"));

    const request = await formRequest();
    const handle = vi.fn();

    await expect(gate(request, handle)).rejects.toThrow("forbidden");
    expect(mockResolveTenantRouting).not.toHaveBeenCalled();
    expect(request.bodyUsed).toBe(false);
    expect(handle).not.toHaveBeenCalled();
  });

  it("asks to be retried when the tenant routing cannot be read", async () => {
    mockResolveTenantRouting.mockRejectedValueOnce(new Error("unavailable"));

    const request = await formRequest();
    const response = await gate(request);

    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("30");
    expect(request.bodyUsed).toBe(false);
    expect(mockGetAdminCurrentUser).not.toHaveBeenCalled();
  });

  it("says the console is unavailable for a suspended tenant", async () => {
    mockResolveTenantRouting.mockResolvedValueOnce("suspended");

    const request = await formRequest({ "accept-language": "en" });
    const response = await gate(request);

    expect(response.status).toBe(503);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({
      message:
        "This site has been suspended, so its admin console cannot be used. Contact the operator of this service for details.",
      ok: false,
    });
    expect(request.bodyUsed).toBe(false);
    expect(mockGetAdminCurrentUser).not.toHaveBeenCalled();
  });

  it("answers not found for a host no tenant claims", async () => {
    mockResolveTenantRouting.mockResolvedValueOnce({
      defaultLocale: null,
      tenantId: null,
    });

    const request = await formRequest();
    const response = await gate(request);

    expect(response.status).toBe(404);
    expect(request.bodyUsed).toBe(false);
    expect(mockGetAdminCurrentUser).not.toHaveBeenCalled();
  });

  it("names the login page coming back to the screen the upload was sent from when the session has ended", async () => {
    mockGetAdminCurrentUser.mockResolvedValueOnce({
      ok: false,
      requiresSignIn: true,
    });

    const request = await formRequest();
    const response = await gate(request);

    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({
      location:
        "/login?next=%2Fseries%2FSERIES001%2Fepisodes%2FEP001&reason=session_revoked",
      message: "Your session is no longer valid. Please sign in again.",
      ok: false,
    });
    expect(request.bodyUsed).toBe(false);
  });

  it("names the login page coming back to the console's top when the referer cannot be read", async () => {
    mockGetAdminCurrentUser.mockResolvedValueOnce({
      ok: false,
      requiresSignIn: true,
    });

    const request = await formRequest({ referer: "not a url" });
    const response = await gate(request);

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      location: "/login?next=%2F&reason=session_revoked",
    });
  });

  it("refuses when the session holds but the operator cannot be read", async () => {
    mockGetAdminCurrentUser.mockResolvedValueOnce({
      ok: false,
      requiresSignIn: false,
    });

    const request = await formRequest();
    const response = await gate(request);

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ message: FORBIDDEN, ok: false });
    expect(request.bodyUsed).toBe(false);
  });

  it("refuses an operator who cannot edit the catalogue", async () => {
    mockGetAdminCurrentUser.mockResolvedValueOnce({
      ok: true,
      user: { name: "Auditor", publicId: "USER0002", role: "tenant_auditor" },
    });

    const request = await formRequest();
    const response = await gate(request);

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ message: FORBIDDEN, ok: false });
    expect(request.bodyUsed).toBe(false);
  });

  it.each([
    ["no", ""],
    ["a zero", "0"],
    ["a negative", "-1"],
    ["a fractional", "1.5"],
    ["a non-numeric", "abc"],
  ])("refuses a body declaring %s length", async (_label, contentLength) => {
    const request = await formRequest({ "content-length": contentLength });
    const response = await gate(request);

    expect(response.status).toBe(411);
    expect(await response.json()).toEqual({
      message: UNREADABLE,
      ok: false,
    });
    expect(request.bodyUsed).toBe(false);
  });

  it("refuses a body declared over the route's limit with the route's message", async () => {
    const request = await formRequest({
      "content-length": String(MAX_BYTES + 1),
    });

    const response = await gate(request);

    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ message: TOO_LARGE, ok: false });
    expect(request.bodyUsed).toBe(false);
  });

  it("refuses while the tenant's other uploads fill its share", async () => {
    const release = reserveUploadBytes(
      TENANT_ID,
      TENANT_UPLOADS_IN_FLIGHT_MAX_BYTES
    );

    try {
      const request = await formRequest();
      const response = await gate(request);

      expect(response.status).toBe(429);
      expect(response.headers.get("retry-after")).toBe("30");
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(await response.json()).toEqual({
        message:
          "Other uploads are being processed right now, so this one was not accepted. Wait a moment and send it again.",
        ok: false,
      });
      expect(request.bodyUsed).toBe(false);
    } finally {
      release?.();
    }
  });

  it("refuses a body that cannot be read as a form, and stops counting it", async () => {
    const body = "not a form";

    const request = new NextRequest(URL, {
      body,
      headers: {
        "content-length": String(body.length),
        "content-type": "application/octet-stream",
        referer: REFERER,
      },
      method: "POST",
    });

    const handle = vi.fn();

    const response = await gate(request, handle);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      message: UNREADABLE,
      ok: false,
    });
    expect(handle).not.toHaveBeenCalled();
    expect(shareIsFree()).toBe(true);
  });

  it("stops counting an upload whose route failed", async () => {
    const request = await formRequest();

    await expect(
      gate(request, () => Promise.reject(new Error("unreachable")))
    ).rejects.toThrow("unreachable");
    expect(shareIsFree()).toBe(true);
  });

  it("keeps counting an upload until the work the route held it for settles", async () => {
    const request = await formRequest();
    const work = Promise.withResolvers<undefined>();

    const response = await gate(request, (form) => {
      form.holdUntil(work.promise);

      return Promise.resolve(NextResponse.json({ ok: true }));
    });

    expect(response.status).toBe(200);
    expect(shareIsFree()).toBe(false);

    work.reject(new Error("stopped"));

    await vi.waitFor(() => expect(shareIsFree()).toBe(true));
  });
});
