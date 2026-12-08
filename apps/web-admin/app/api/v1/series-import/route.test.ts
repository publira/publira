import { strToU8, zipSync } from "fflate";
import { NextRequest } from "next/server";
import type * as NextServerModule from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as AdminAuthModule from "#lib/admin-auth";
import { JSON_KEEPALIVE_INTERVAL_MS } from "#lib/json-keepalive-body";
import { SERIES_IMPORT_MAX_BYTES } from "#lib/series-import-manifest";
import type { SeriesImportRow } from "#lib/series-import-manifest";
import {
  reserveUploadBytes,
  TENANT_UPLOADS_IN_FLIGHT_MAX_BYTES,
} from "#lib/upload-allowance";

const {
  mockAfter,
  mockAssertSameOrigin,
  mockGetAdminCurrentUser,
  mockGetTenantCurrency,
  mockResolveTenantRouting,
  mockRevalidateTag,
  mockStartSeriesImport,
} = vi.hoisted(() => ({
  mockAfter: vi.fn<(task: () => Promise<void>) => void>(),
  mockAssertSameOrigin: vi.fn(),
  mockGetAdminCurrentUser: vi.fn(),
  mockGetTenantCurrency: vi.fn(),
  mockResolveTenantRouting: vi.fn(),
  mockRevalidateTag: vi.fn(),
  mockStartSeriesImport: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidateTag: mockRevalidateTag }));

// `after` holds its task until the answer has been sent, which a test stands in
// for by running the tasks itself.
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof NextServerModule>()),
  after: mockAfter,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/tenant", () => ({
  SUSPENDED_TENANT: "suspended",
  resolveTenantRouting: mockResolveTenantRouting,
}));

vi.mock("#lib/locale", () => ({ getAdminLocale: () => Promise.resolve("en") }));

vi.mock("#lib/admin-auth", async (importOriginal) => ({
  ...(await importOriginal<typeof AdminAuthModule>()),
  getAdminCurrentUser: mockGetAdminCurrentUser,
}));

vi.mock("#lib/public-api", () => ({
  getTenantCurrency: mockGetTenantCurrency,
}));

vi.mock("#lib/dashboard", () => ({
  tenantDashboardCacheTag: (tenantId: string) => `dashboard-${tenantId}`,
}));

vi.mock("#lib/episode", () => ({
  episodesCacheTag: (tenantId: string) => `episodes-${tenantId}`,
}));

vi.mock("#lib/series", () => ({
  seriesCacheTag: (tenantId: string, publicId: string) =>
    `series-${tenantId}-${publicId}`,
  seriesListCacheTag: (tenantId: string) => `series-list-${tenantId}`,
}));

vi.mock("#lib/series-import", () => ({
  startSeriesImport: mockStartSeriesImport,
}));

const { POST } = await import("./route");

const TENANT_ID = "11111111-1111-4111-8111-111111111111";
const URL = "https://admin.example.test/api/v1/series-import";
const REFERER = "https://admin.example.test/series";

/** A manifest as a test writes it. */
interface Manifest {
  episodes: { pages: string[]; title: string }[];
  series: { id: string } | { title: string };
  version: number;
}

const zipFile = (manifest: Manifest) => {
  const zip = zipSync({
    "ep01/001.png": strToU8("page"),
    "publira-import.json": strToU8(JSON.stringify(manifest)),
  });

  return new File([new Uint8Array(zip)], "import.zip", {
    type: "application/zip",
  });
};

/** Runs what the route left for after its answer, as Next.js would. */
const runAfterTasks = async () => {
  const tasks = mockAfter.mock.calls.map(([task]) => task);

  mockAfter.mockClear();
  await Promise.all(tasks.map((task) => task()));
};

const importedRow: SeriesImportRow = {
  pageCount: 1,
  position: 1,
  status: "imported",
  title: "Episode 1",
};

const validManifest = {
  episodes: [{ pages: ["ep01/001.png"], title: "Episode 1" }],
  series: { title: "A series" },
  version: 1,
};

/** The form as a browser sends it, with the length it declares. */
const post = async (
  fields: Record<string, File | string>,
  headers: Record<string, string> = {}
) => {
  const formData = new FormData();

  for (const [name, value] of Object.entries(fields)) {
    formData.set(name, value);
  }

  const encoded = new Request(URL, { body: formData, method: "POST" });
  const body = await encoded.arrayBuffer();

  const request = new NextRequest(URL, {
    body,
    headers: {
      "content-length": String(body.byteLength),
      "content-type": encoded.headers.get("content-type") ?? "",
      referer: REFERER,
      ...headers,
    },
    method: "POST",
  });

  return POST(request);
};

describe("POST /api/v1/series-import", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockResolveTenantRouting.mockResolvedValue({
      defaultLocale: "en",
      tenantId: TENANT_ID,
    });
    mockGetAdminCurrentUser.mockResolvedValue({
      ok: true,
      user: { name: "Editor", publicId: "USER0001", role: "tenant_editor" },
    });
    mockGetTenantCurrency.mockResolvedValue("JPY");
    mockStartSeriesImport.mockImplementation(() =>
      Promise.resolve({
        ok: true,
        rows: Promise.resolve([importedRow]),
        seriesPublicId: "SERIES001",
      })
    );
  });

  it("runs a checked manifest for the host's tenant and expires its tags", async () => {
    const response = await post({ archive: zipFile(validManifest) });

    expect(mockAssertSameOrigin).toHaveBeenCalledOnce();
    expect(mockStartSeriesImport).toHaveBeenCalledWith(
      expect.objectContaining({
        target: expect.objectContaining({ kind: "new", title: "A series" }),
      }),
      expect.objectContaining({
        currency: "JPY",
        locale: "en",
        tenantId: TENANT_ID,
      })
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("x-accel-buffering")).toBe("no");
    expect(await response.json()).toEqual({
      message: "Imported 1 episode.",
      ok: true,
      rows: [importedRow],
      seriesPublicId: "SERIES001",
    });

    expect(mockRevalidateTag).not.toHaveBeenCalled();
    await runAfterTasks();

    for (const tag of [
      `series-list-${TENANT_ID}`,
      `series-${TENANT_ID}-SERIES001`,
      `episodes-${TENANT_ID}`,
      `dashboard-${TENANT_ID}`,
    ]) {
      expect(mockRevalidateTag).toHaveBeenCalledWith(tag, { expire: 0 });
    }
  });

  it("keeps the connection busy while the episodes are created", async () => {
    vi.useFakeTimers();

    try {
      const { promise, resolve } = Promise.withResolvers<SeriesImportRow[]>();

      mockStartSeriesImport.mockResolvedValue({
        ok: true,
        rows: promise,
        seriesPublicId: "SERIES001",
      });

      const response = await post({ archive: zipFile(validManifest) });

      expect(response.status).toBe(200);

      const reader = response.body?.getReader();
      const decoder = new TextDecoder();
      let text = "";

      // Eleven minutes of an import, past CloudFront's ten.
      for (let tick = 0; tick < 44; tick += 1) {
        // oxlint-disable-next-line no-await-in-loop, react-doctor/async-await-in-loop -- each read is what one interval sent
        const chunk = await reader?.read();

        text += decoder.decode(chunk?.value);
        // oxlint-disable-next-line no-await-in-loop, react-doctor/async-await-in-loop -- time passes between the reads
        await vi.advanceTimersByTimeAsync(JSON_KEEPALIVE_INTERVAL_MS);
      }

      expect(text).toBe("\n".repeat(44));

      resolve([importedRow]);

      for (;;) {
        // oxlint-disable-next-line no-await-in-loop, react-doctor/async-await-in-loop -- the rest of the body, in order
        const chunk = await reader?.read();

        if (!chunk || chunk.done) {
          break;
        }

        text += decoder.decode(chunk.value);
      }

      expect(JSON.parse(text)).toMatchObject({
        ok: true,
        rows: [importedRow],
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("answers the rows of an import that stopped, and still expires its tags", async () => {
    mockStartSeriesImport.mockResolvedValue({
      ok: true,
      rows: Promise.resolve([{ ...importedRow, status: "failed" }]),
      seriesPublicId: "SERIES001",
    });

    const response = await post({ archive: zipFile(validManifest) });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.ok).toBe(false);
    expect(body.rows).toHaveLength(1);

    await runAfterTasks();
    expect(mockRevalidateTag).toHaveBeenCalled();
  });

  it("expires the tags of an import nobody is reading the answer to", async () => {
    const { promise, resolve } = Promise.withResolvers<SeriesImportRow[]>();

    mockStartSeriesImport.mockResolvedValue({
      ok: true,
      rows: promise,
      seriesPublicId: "SERIES001",
    });

    const response = await post({ archive: zipFile(validManifest) });

    await response.body?.cancel();

    const tasks = runAfterTasks();

    expect(mockRevalidateTag).not.toHaveBeenCalled();

    resolve([importedRow]);
    await tasks;

    expect(mockRevalidateTag).toHaveBeenCalledWith(`episodes-${TENANT_ID}`, {
      expire: 0,
    });
  });

  it("creates nothing for a manifest naming a page not in the ZIP, and names it", async () => {
    const response = await post({
      archive: zipFile({
        ...validManifest,
        episodes: [{ pages: ["gone.png"], title: "Episode 1" }],
      }),
    });

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      message: "This ZIP cannot be imported.",
      ok: false,
      problems: ["Episode 1: gone.png is not in the ZIP."],
    });
    expect(mockStartSeriesImport).not.toHaveBeenCalled();
  });

  it("holds the manifest to the series the episode list names", async () => {
    const response = await post({
      archive: zipFile(validManifest),
      series_public_id: "SERIES001",
    });

    expect(response.status).toBe(422);
    expect(mockStartSeriesImport).not.toHaveBeenCalled();
  });

  it("refuses a declared length over the limit, before reading", async () => {
    const response = await post(
      { archive: zipFile(validManifest) },
      { "content-length": String(SERIES_IMPORT_MAX_BYTES + 1) }
    );

    const body = await response.json();

    expect(response.status).toBe(413);
    expect(body.message).toBe(
      "The ZIP is larger than one import takes. Keep each ZIP to 256MB or less, or import over several ZIPs."
    );
    expect(mockStartSeriesImport).not.toHaveBeenCalled();
  });

  it("refuses an operator who may not edit the tenant", async () => {
    mockGetAdminCurrentUser.mockResolvedValue({
      ok: true,
      user: { name: "Viewer", publicId: "USER0002", role: "tenant_viewer" },
    });

    const response = await post({ archive: zipFile(validManifest) });

    expect(response.status).toBe(403);
    expect(mockStartSeriesImport).not.toHaveBeenCalled();
  });

  it("refuses a form without a ZIP", async () => {
    const response = await post({ other: "x" });

    expect(response.status).toBe(400);
  });

  it("refuses while the tenant's currency cannot be read", async () => {
    mockGetTenantCurrency.mockResolvedValue(null);

    const response = await post({ archive: zipFile(validManifest) });

    expect(response.status).toBe(503);
    expect(mockStartSeriesImport).not.toHaveBeenCalled();
  });

  it("answers the series the API would not find", async () => {
    mockStartSeriesImport.mockResolvedValue({ notFound: true, ok: false });

    const response = await post({
      archive: zipFile({ ...validManifest, series: { id: "NOPE" } }),
    });

    expect(response.status).toBe(422);
    expect(mockAfter).not.toHaveBeenCalled();
  });

  it("refuses an import while the tenant's other uploads fill its share, before reading the body", async () => {
    const release = reserveUploadBytes(TENANT_ID, 1);

    try {
      const response = await post(
        { archive: zipFile(validManifest) },
        { "content-length": String(TENANT_UPLOADS_IN_FLIGHT_MAX_BYTES) }
      );

      expect(response.status).toBe(429);
      expect(response.headers.get("retry-after")).toBe("30");
      const body = await response.json();

      expect(body.message).toBe(
        "Other uploads are being processed right now, so this one was not accepted. Wait a moment and send it again."
      );
      expect(mockStartSeriesImport).not.toHaveBeenCalled();
    } finally {
      release?.();
    }
  });

  it("counts an import until its last episode, not until its answer starts", async () => {
    const { promise, resolve } = Promise.withResolvers<SeriesImportRow[]>();

    mockStartSeriesImport.mockResolvedValue({
      ok: true,
      rows: promise,
      seriesPublicId: "SERIES001",
    });

    const response = await post({ archive: zipFile(validManifest) });

    expect(response.status).toBe(200);
    expect(
      reserveUploadBytes(TENANT_ID, TENANT_UPLOADS_IN_FLIGHT_MAX_BYTES)
    ).toBeNull();

    resolve([importedRow]);
    await response.json();

    const release = reserveUploadBytes(
      TENANT_ID,
      TENANT_UPLOADS_IN_FLIGHT_MAX_BYTES
    );

    expect(release).not.toBeNull();
    release?.();
  });
});
