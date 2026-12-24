import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  endedSessionError,
  runRealSessionReauthOnce,
} from "#lib/auth-session.testing";

const {
  mockAssertSameOrigin,
  mockGetTenantDefaultLocale,
  mockRedirect,
  mockRequestMyDataExport,
  mockRequirePublicSession,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockGetTenantDefaultLocale: vi.fn(),
  mockRedirect: vi.fn((path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  }),
  mockRequestMyDataExport: vi.fn(),
  mockRequirePublicSession: vi.fn(),
}));

const mockWithPublicSessionReauth = await vi.hoisted(async () => {
  const { createSessionReauthMock } = await import("#lib/auth-session.testing");

  return createSessionReauthMock();
});

vi.mock("next/headers", () => ({ cookies: () => ({ get: vi.fn() }) }));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

vi.mock("#lib/auth-session", () => ({
  requirePublicSession: mockRequirePublicSession,
  withPublicSessionReauth: mockWithPublicSessionReauth,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/data-export", () => ({
  requestMyDataExport: mockRequestMyDataExport,
}));

vi.mock("#lib/session", () => ({
  resolveAccessToken: () => Promise.resolve("access-token"),
}));

vi.mock("#lib/tenant", () => ({
  getTenantDefaultLocale: mockGetTenantDefaultLocale,
}));

const { requestDataExportAction } = await import("./data-export-actions");

const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const form = (fields: Record<string, string> = {}): FormData => {
  const data = new FormData();

  for (const [name, value] of Object.entries({
    locale: "en",
    tenantId: TENANT_ID,
    ...fields,
  })) {
    data.set(name, value);
  }

  return data;
};

/** The settings screen the Action ends on, with the notice it carries. */
const settingsNotice = (notice: string, prefix = ""): string =>
  `NEXT_REDIRECT:${prefix}/settings?${new URLSearchParams({ notice })}`;

beforeEach(() => {
  vi.clearAllMocks();
  mockGetTenantDefaultLocale.mockResolvedValue("en");
  mockRequirePublicSession.mockResolvedValue("session-token");
  mockRequestMyDataExport.mockResolvedValue({ ok: true });
});

describe("requestDataExportAction", () => {
  it("asks for the archive and returns to the section, which now shows it being prepared", async () => {
    await expect(requestDataExportAction(form())).rejects.toThrow(
      settingsNotice("data_export_requested")
    );
    expect(mockAssertSameOrigin).toHaveBeenCalledOnce();
    expect(mockRequestMyDataExport).toHaveBeenCalledWith(
      TENANT_ID,
      "session-token"
    );
  });

  it("returns to the screen in the locale it is on", async () => {
    await expect(
      requestDataExportAction(form({ locale: "ja" }))
    ).rejects.toThrow(settingsNotice("data_export_requested", "/ja"));
  });

  it.each([
    ["in-progress", "data_export_in_progress"],
    ["storage-not-configured", "data_export_storage_unavailable"],
    ["precondition", "data_export_request_failed"],
    // A request past the platform's limit keeps the shared wording.
    ["rate-limited", "rate_limited"],
  ])("reports the %s refusal", async (refusal, notice) => {
    mockRequestMyDataExport.mockResolvedValue({ ok: false, refusal });

    await expect(requestDataExportAction(form())).rejects.toThrow(
      settingsNotice(notice)
    );
  });

  it.each([
    ["names no tenant", ""],
    ["names something that is not a tenant ID", "not-a-tenant"],
  ])(
    "returns a form that %s to the section without reading the tenant",
    async (_case, tenantId) => {
      await expect(requestDataExportAction(form({ tenantId }))).rejects.toThrow(
        settingsNotice("data_export_request_failed", "/en")
      );
      expect(mockGetTenantDefaultLocale).not.toHaveBeenCalled();
      expect(mockRequestMyDataExport).not.toHaveBeenCalled();
    }
  );

  describe("a request from another origin", () => {
    it("is refused before anything is sent", async () => {
      mockAssertSameOrigin.mockRejectedValueOnce(
        new Error("cross-origin request")
      );

      await expect(requestDataExportAction(form())).rejects.toThrow(
        "cross-origin request"
      );
      expect(mockRequirePublicSession).not.toHaveBeenCalled();
      expect(mockRequestMyDataExport).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    });
  });
});

describe("a session the API turns away", () => {
  it("sends the reader to sign in and back to the screen", async () => {
    mockRequestMyDataExport.mockRejectedValueOnce(endedSessionError());
    await runRealSessionReauthOnce(mockWithPublicSessionReauth);

    await expect(requestDataExportAction(form())).rejects.toThrow(
      "NEXT_REDIRECT:/login?returnTo=%2Fsettings&reason=session_revoked"
    );
    expect(mockWithPublicSessionReauth).toHaveBeenCalledExactlyOnceWith(
      "en",
      "/settings",
      expect.any(Function),
      TENANT_ID
    );
  });
});
