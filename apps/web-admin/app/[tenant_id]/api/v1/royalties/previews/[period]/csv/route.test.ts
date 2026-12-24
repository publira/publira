import {
  Code,
  ConnectError,
  ErrorInfoSchema,
} from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockApi, mockGetAccessToken, mockRedirect } = vi.hoisted(() => ({
  mockApi: {
    auth: { getTenant: vi.fn() },
    royalties: { exportRoyaltyStatementPreview: vi.fn() },
  },
  mockGetAccessToken: vi.fn(),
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
  createAdminApiClient: () => mockApi,
}));

vi.mock("next/cache", () => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
}));

vi.mock("#lib/session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("next/navigation", () => ({
  redirect: mockRedirect,
}));

const { GET } = await import("./route");

const TENANT_ID = "11111111-1111-4111-8111-111111111111";

const CSV = new TextEncoder().encode(
  "\uFEFFperiod,creator_id,creator_name\r\n2026-09,,Aki\r\n"
);

const exportTooLarge = () =>
  new ConnectError(
    "the export would hold more than 100000 rows: narrow what it covers",
    Code.FailedPrecondition,
    undefined,
    [
      {
        desc: ErrorInfoSchema,
        value: {
          domain: "publira",
          metadata: { max_rows: "100000" },
          reason: "EXPORT_TOO_LARGE",
        },
      },
    ]
  );

const SESSION = { headers: { Authorization: "Bearer session-token" } };

const download = (overrides?: { period?: string; tenantId?: string }) =>
  GET(
    new Request("https://admin.example.test/api/v1/royalties/previews/x/csv"),
    {
      params: Promise.resolve({
        period: overrides?.period ?? "2026-09",
        tenant_id: overrides?.tenantId ?? TENANT_ID,
      }),
    }
  );

describe("GET /api/v1/royalties/previews/[period]/csv", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAccessToken.mockResolvedValue("session-token");
    mockApi.auth.getTenant.mockResolvedValue({
      tenant: { name: "Royalty Press", publicId: "RoyaTNNTAAA1" },
    });
    mockApi.royalties.exportRoyaltyStatementPreview.mockResolvedValue({
      csv: CSV,
    });
  });

  it("forwards the session and names the file after the tenant and month, as provisional", async () => {
    const response = await download();

    expect(
      mockApi.royalties.exportRoyaltyStatementPreview
    ).toHaveBeenCalledWith(
      { period: "2026-09", tenant: { tenantId: TENANT_ID } },
      SESSION
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="royalties-provisional-RoyaTNNTAAA1-2026-09.csv"'
    );
    expect(response.headers.get("content-type")).toBe(
      "text/csv; charset=utf-8"
    );
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(CSV);
  });

  it.each([
    ["a period that is not a month", { period: "2026-13" }],
    ["a tenant id the proxy would never rewrite", { tenantId: "not-a-tenant" }],
  ])("answers not found for %s", async (_label, overrides) => {
    const response = await download(overrides);

    expect(response.status).toBe(404);
    expect(
      mockApi.royalties.exportRoyaltyStatementPreview
    ).not.toHaveBeenCalled();
  });

  it("answers not found when the tenant cannot be read", async () => {
    mockApi.auth.getTenant.mockRejectedValueOnce(
      new ConnectError("no such tenant", Code.NotFound)
    );

    const response = await download();

    expect(response.status).toBe(404);
  });

  it("sends a rejected session to login and back to the open month", async () => {
    mockApi.royalties.exportRoyaltyStatementPreview.mockRejectedValueOnce(
      new ConnectError("session expired", Code.Unauthenticated)
    );
    mockApi.auth.getTenant.mockRejectedValueOnce(
      new ConnectError("session expired", Code.Unauthenticated)
    );

    await expect(download()).rejects.toThrow("NEXT_REDIRECT");
    expect(mockRedirect).toHaveBeenCalledWith(
      "/login?next=%2Froyalties%3Fperiod%3D2026-09&reason=session_revoked"
    );
  });

  it.each([
    [
      "a month closed since the screen was read",
      new ConnectError("the month is closed", Code.FailedPrecondition),
      "/royalties?period=2026-09",
    ],
    [
      "a month with more lines than a file holds",
      exportTooLarge(),
      "/royalties?period=2026-09&export_too_large=100000",
    ],
    [
      "a server of the previous release",
      new ConnectError("not implemented", Code.Unimplemented),
      "/royalties?period=2026-09&export_unavailable=true",
    ],
  ])("returns %s to the open month", async (_label, error, href) => {
    mockApi.royalties.exportRoyaltyStatementPreview.mockRejectedValueOnce(
      error
    );

    await expect(download()).rejects.toThrow("NEXT_REDIRECT");
    expect(mockRedirect).toHaveBeenCalledWith(href);
  });
});
