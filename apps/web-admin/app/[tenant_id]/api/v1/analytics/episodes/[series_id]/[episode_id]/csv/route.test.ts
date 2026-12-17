import { StatsExportKind } from "@publira/api-client/admin/engagement";
import {
  Code,
  ConnectError,
  ErrorInfoSchema,
} from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockApi, mockGetAccessToken, mockRedirect } = vi.hoisted(() => ({
  mockApi: {
    auth: { getTenant: vi.fn() },
    engagement: { exportStats: vi.fn() },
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
const EPISODE_ID = "018f0e6d-2000-7000-8000-000000000001";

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

const download = (query = "?from=2025-03-03&to=2025-03-09") =>
  GET(
    new Request(
      `https://admin.example.test/api/v1/analytics/episodes/SER001/EP001/csv${query}`
    ),
    {
      params: Promise.resolve({
        episode_id: "EP001",
        series_id: "SER001",
        tenant_id: TENANT_ID,
      }),
    }
  );

describe("GET /api/v1/analytics/episodes/[series_id]/[episode_id]/csv", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAccessToken.mockResolvedValue("session-token");
    mockApi.auth.getTenant.mockResolvedValue({
      tenant: { name: "Analytics Press", publicId: "AnlyTNNTAAA1" },
    });
    mockApi.engagement.exportStats.mockResolvedValue({
      csv: new TextEncoder().encode("﻿start_date\r\n"),
    });
  });

  it("saves the episode's drop-off under the tenant, the episode, and the period", async () => {
    const response = await download(
      `?from=2025-03-03&to=2025-03-09&episode_id=${EPISODE_ID}`
    );

    expect(mockApi.engagement.exportStats).toHaveBeenCalledWith(
      {
        endDate: "2025-03-09",
        episodeId: EPISODE_ID,
        episodePublicId: "EP001",
        kind: StatsExportKind.EPISODE_DROP_OFF,
        startDate: "2025-03-03",
        tenant: { tenantId: TENANT_ID },
      },
      SESSION
    );
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="drop-off-AnlyTNNTAAA1-EP001-2025-03-03--2025-03-09.csv"'
    );
  });

  it("names the episode by its public ID alone for a link without its key", async () => {
    await download();

    expect(mockApi.engagement.exportStats).toHaveBeenCalledWith(
      expect.objectContaining({ episodeId: "", episodePublicId: "EP001" }),
      SESSION
    );
  });

  it("answers not found for an episode the tenant does not have", async () => {
    mockApi.engagement.exportStats.mockRejectedValueOnce(
      new ConnectError("no such episode", Code.NotFound)
    );

    const response = await download();

    expect(response.status).toBe(404);
  });

  it("sends a rejected session to login and back to the episode's drop-off", async () => {
    mockApi.engagement.exportStats.mockRejectedValueOnce(
      new ConnectError("session expired", Code.Unauthenticated)
    );

    await expect(download()).rejects.toThrow("NEXT_REDIRECT");
    expect(mockRedirect).toHaveBeenCalledWith(
      `/login?${new URLSearchParams({
        next: "/analytics/episodes/SER001/EP001?from=2025-03-03&to=2025-03-09",
        reason: "session_revoked",
      })}`
    );
  });

  it("brings a drop-off with more rows than a file holds back to the episode's drop-off, with the bound", async () => {
    mockApi.engagement.exportStats.mockRejectedValueOnce(exportTooLarge());

    await expect(download()).rejects.toThrow("NEXT_REDIRECT");
    expect(mockRedirect).toHaveBeenCalledWith(
      "/analytics/episodes/SER001/EP001?from=2025-03-03&to=2025-03-09&export_too_large=100000"
    );
  });
});
