import { Code, ConnectError } from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetTenant, mockRedirect } = vi.hoisted(() => ({
  mockGetTenant: vi.fn(),
  mockRedirect: vi.fn((path: string) => {
    throw new Error(`NEXT_REDIRECT ${path}`);
  }),
}));

// The login redirect for a rejected session reads the session cookie to prove
// the rejection; these requests carry none.
vi.mock("next/headers", () => ({
  cookies: () => Promise.resolve({ get: () => {} }),
}));

vi.mock("@publira/api-client/admin/client", () => ({
  createAdminApiClient: () => ({ auth: { getTenant: mockGetTenant } }),
}));

vi.mock("next/cache", () => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
}));

vi.mock("#lib/session", () => ({
  getAccessToken: () => Promise.resolve("session-token"),
}));

vi.mock("next/navigation", () => ({
  redirect: mockRedirect,
}));

const { csvDownloadResponse } = await import("./csv-download");

type CsvExport = Awaited<Parameters<typeof csvDownloadResponse>[0]["file"]>;

const EXPORTED: CsvExport = {
  csv: new TextEncoder().encode("row_type\r\n"),
  ok: true,
};

const LOGIN_PATH =
  "/login?next=%2Fpurchases%3Ffrom%3D2026-01-01&reason=session_revoked";

const download = (file: CsvExport) =>
  csvDownloadResponse({
    file: Promise.resolve(file),
    fileName: (tenantPublicId) => `purchases-${tenantPublicId}.csv`,
    returnHref: "/purchases?from=2026-01-01",
    tenantId: "11111111-1111-4111-8111-111111111111",
  });

describe("csvDownloadResponse", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetTenant.mockResolvedValue({
      tenant: { name: "Purchases Press", publicId: "PrchTNNTAAA1" },
    });
  });

  it("sends the operator to login when only the tenant read rejects the session", async () => {
    mockGetTenant.mockRejectedValueOnce(
      new ConnectError("session expired", Code.Unauthenticated)
    );

    await expect(download(EXPORTED)).rejects.toThrow("NEXT_REDIRECT");
    expect(mockRedirect).toHaveBeenCalledExactlyOnceWith(LOGIN_PATH);
  });

  it("sends the operator to login when only the export rejects the session", async () => {
    await expect(download({ ok: false, reason: "signedOut" })).rejects.toThrow(
      "NEXT_REDIRECT"
    );
    expect(mockRedirect).toHaveBeenCalledExactlyOnceWith(LOGIN_PATH);
  });

  it("answers not found for an exported file whose tenant is not visible", async () => {
    mockGetTenant.mockRejectedValueOnce(
      new ConnectError("no such tenant", Code.NotFound)
    );

    const response = await download(EXPORTED);

    expect(response.status).toBe(404);
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("fails rather than answering not found when the tenant cannot be read", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mockGetTenant.mockRejectedValueOnce(
      new ConnectError("connection refused", Code.Unavailable)
    );

    await expect(download(EXPORTED)).rejects.toThrow(
      "The tenant could not be read."
    );
    expect(mockRedirect).not.toHaveBeenCalled();

    warn.mockRestore();
  });
});
