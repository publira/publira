import { Code, ConnectError } from "@publira/api-client/errors";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as AdminAuthModule from "#lib/auth";
import {
  EPISODE_PAGES_UPLOAD_BODY_MAX_BYTES,
  EPISODE_PAGES_UPLOAD_MAX_BYTES,
} from "#lib/episode-pages-upload";
import {
  reserveUploadBytes,
  TENANT_UPLOADS_IN_FLIGHT_MAX_BYTES,
} from "#lib/upload-allowance";

const {
  mockAssertSameOrigin,
  mockGetAdminCurrentUser,
  mockResolveTenantRouting,
  mockRevalidateTag,
  mockUploadEpisodePages,
  mockWithReviewReopened,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockGetAdminCurrentUser: vi.fn(),
  mockResolveTenantRouting: vi.fn(),
  mockRevalidateTag: vi.fn(),
  mockUploadEpisodePages: vi.fn(),
  mockWithReviewReopened: vi.fn(),
}));

// The login redirect for a rejected session reads the session cookie to prove
// the rejection; these requests carry none.
vi.mock("next/headers", () => ({
  cookies: () => Promise.resolve({ get: () => {} }),
}));

vi.mock("next/cache", () => ({ revalidateTag: mockRevalidateTag }));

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

vi.mock("#lib/episode", () => ({
  episodeCacheTag: (tenantId: string, episodeId: string) =>
    `tenant:${tenantId}:episodes:${episodeId}`,
  episodesCacheTag: (tenantId: string) => `tenant:${tenantId}:episodes`,
  uploadEpisodePages: mockUploadEpisodePages,
}));

vi.mock("#lib/episode-review", () => ({
  withReviewReopened: mockWithReviewReopened,
}));

const { POST } = await import("./route");

const TENANT_ID = "11111111-1111-4111-8111-111111111111";
const EPISODE_ID = "018f0e6a-4000-7000-8000-000000000001";
const SERIES_ID = "018f0e6a-3000-7000-8000-000000000001";
const URL = "https://admin.example.test/api/v1/episode-pages";
const REFERER = "https://admin.example.test/series/SERIES001/episodes/EP001";

const TOO_LARGE =
  "The files are larger than one upload takes. Keep each upload to 128MB or less, or add the pages over several uploads.";

const pagesForm = (fields: Record<string, File | string>) => {
  const formData = new FormData();
  formData.set("episode_id", EPISODE_ID);
  formData.set("series_id", SERIES_ID);

  for (const [name, value] of Object.entries(fields)) {
    formData.append(name, value);
  }

  return formData;
};

/** Runs the save, and answers whether it took the approval back. */
const answerReviewReopened = (reviewReopened: boolean) => {
  mockWithReviewReopened.mockImplementation(
    async (
      _target: { episodeId: string; tenantId: string },
      save: () => Promise<object>
    ) => ({
      ...(await save()),
      reviewReopened,
    })
  );
};

/** The form as a browser sends it, with the length it declares. */
const upload = async (
  formData: FormData,
  headers: Record<string, string> = {}
) => {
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

  return { request, response: await POST(request) };
};

describe("POST /api/v1/episode-pages", () => {
  beforeEach(() => {
    answerReviewReopened(false);
    mockResolveTenantRouting.mockResolvedValue({
      defaultLocale: "en",
      tenantId: TENANT_ID,
    });
    mockGetAdminCurrentUser.mockResolvedValue({
      ok: true,
      user: { name: "Editor", publicId: "USER0001", role: "tenant_editor" },
    });
    mockUploadEpisodePages.mockResolvedValue({ ok: true, uploadedCount: 2 });
  });

  it("adds the page images to the host's tenant and expires the episode's tags", async () => {
    const { response } = await upload(
      pagesForm({
        pages: new File(["a"], "1.png", { type: "image/png" }),
        upload_mode: "pages",
      })
    );

    expect(mockAssertSameOrigin).toHaveBeenCalledOnce();
    expect(mockUploadEpisodePages).toHaveBeenCalledWith(
      {
        episodeId: EPISODE_ID,
        pages: [expect.objectContaining({ name: "1.png" })],
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockRevalidateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:episodes`,
      {
        expire: 0,
      }
    );
    expect(mockRevalidateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:episodes:${EPISODE_ID}`,
      { expire: 0 }
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({
      message: "Page images added.",
      ok: true,
    });
  });

  it("says that the episode is back in review when its approval was taken back", async () => {
    answerReviewReopened(true);

    const { response } = await upload(
      pagesForm({
        pages: new File(["a"], "1.png", { type: "image/png" }),
        upload_mode: "pages",
      })
    );

    expect(mockWithReviewReopened).toHaveBeenCalledExactlyOnceWith(
      { episodeId: EPISODE_ID, tenantId: TENANT_ID },
      expect.any(Function)
    );
    await expect(response.json()).resolves.toEqual({
      message:
        "Saved. The episode is in review again and will not be published until a Tenant admin approves it.",
      ok: true,
    });
  });

  it("sends a ZIP with the series it is unpacked against", async () => {
    const { response } = await upload(
      pagesForm({
        archive: new File(["zip"], "pages.zip", { type: "application/zip" }),
        upload_mode: "zip",
      })
    );

    expect(response.status).toBe(200);
    expect(mockUploadEpisodePages).toHaveBeenCalledWith(
      {
        archive: expect.objectContaining({ name: "pages.zip" }),
        episodeId: EPISODE_ID,
        seriesId: SERIES_ID,
        tenantId: TENANT_ID,
      },
      "en"
    );
  });

  it("refuses a body declared over the limit without reading it", async () => {
    const { request, response } = await upload(
      pagesForm({ upload_mode: "pages" }),
      { "content-length": String(EPISODE_PAGES_UPLOAD_BODY_MAX_BYTES + 1) }
    );

    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({
      message: TOO_LARGE,
      ok: false,
    });
    expect(request.bodyUsed).toBe(false);
    expect(mockUploadEpisodePages).not.toHaveBeenCalled();
  });

  // A body this size is written and parsed for real, which a busy runner
  // stretches past the default timeout.
  it("adds a ZIP of exactly the limit, which arrives with its framing on top", async () => {
    const { response } = await upload(
      pagesForm({
        archive: new File(
          [new Uint8Array(EPISODE_PAGES_UPLOAD_MAX_BYTES)],
          "pages.zip",
          { type: "application/zip" }
        ),
        upload_mode: "zip",
      })
    );

    expect(response.status).toBe(200);
    expect(mockUploadEpisodePages).toHaveBeenCalledOnce();
  }, 30_000);

  it("refuses page images over the limit in a body within it, without sending them to the API", async () => {
    const formData = pagesForm({ upload_mode: "pages" });

    for (const [name, bytes] of [
      ["1.png", EPISODE_PAGES_UPLOAD_MAX_BYTES / 2 + 1],
      ["2.png", EPISODE_PAGES_UPLOAD_MAX_BYTES / 2],
    ] as const) {
      formData.append(
        "pages",
        new File([new Uint8Array(bytes)], name, { type: "image/png" })
      );
    }

    const { response } = await upload(formData);

    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ message: TOO_LARGE, ok: false });
    expect(mockUploadEpisodePages).not.toHaveBeenCalled();
  }, 30_000);

  it("refuses an operator who cannot edit the catalogue, before reading the body", async () => {
    mockGetAdminCurrentUser.mockResolvedValueOnce({
      ok: true,
      user: { name: "Auditor", publicId: "USER0002", role: "tenant_auditor" },
    });

    const { request, response } = await upload(
      pagesForm({ upload_mode: "pages" })
    );

    expect(response.status).toBe(403);
    expect(request.bodyUsed).toBe(false);
    expect(mockUploadEpisodePages).not.toHaveBeenCalled();
  });

  it("refuses a file that is not a ZIP in ZIP mode", async () => {
    const { response } = await upload(
      pagesForm({
        archive: new File(["text"], "pages.txt", { type: "text/plain" }),
        upload_mode: "zip",
      })
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      message: "Select a ZIP (.zip) file.",
      ok: false,
    });
    expect(mockUploadEpisodePages).not.toHaveBeenCalled();
  });

  it("refuses an archive sent without its series", async () => {
    const formData = pagesForm({
      archive: new File(["zip"], "pages.zip", { type: "application/zip" }),
      upload_mode: "zip",
    });

    formData.delete("series_id");

    const { response } = await upload(formData);

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      message: "Series ID is missing.",
      ok: false,
    });
  });

  it("refuses page mode with no image chosen", async () => {
    const { response } = await upload(pagesForm({ upload_mode: "pages" }));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      message: "Select page images to add.",
      ok: false,
    });
  });

  it("shows the failure the API reported and leaves the tags alone", async () => {
    mockUploadEpisodePages.mockResolvedValueOnce({
      message: "The ePub could not be parsed.",
      ok: false,
    });

    const { response } = await upload(
      pagesForm({
        pages: new File(["a"], "1.png", { type: "image/png" }),
        upload_mode: "pages",
      })
    );

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      message: "The ePub could not be parsed.",
      ok: false,
    });
    expect(mockRevalidateTag).not.toHaveBeenCalled();
  });

  it("expires the episode's tags when the API call failed without an answer, and says so", async () => {
    mockUploadEpisodePages.mockResolvedValueOnce({
      message: "Could not connect to the server. Please try again later.",
      ok: false,
      outcomeUnknown: true,
    });

    const { response } = await upload(
      pagesForm({
        pages: new File(["a"], "1.png", { type: "image/png" }),
        upload_mode: "pages",
      })
    );

    expect(response.status).toBe(422);
    expect(await response.json()).toEqual({
      message: "Could not connect to the server. Please try again later.",
      ok: false,
      outcomeUnknown: true,
    });
    expect(mockRevalidateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:episodes`,
      {
        expire: 0,
      }
    );
    expect(mockRevalidateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:episodes:${EPISODE_ID}`,
      { expire: 0 }
    );
  });

  it("names the login page when the API rejects the session during the upload", async () => {
    mockUploadEpisodePages.mockRejectedValueOnce(
      new ConnectError("session expired", Code.Unauthenticated)
    );

    const { response } = await upload(
      pagesForm({
        pages: new File(["a"], "1.png", { type: "image/png" }),
        upload_mode: "pages",
      })
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({
      location: expect.stringMatching(/^\/login\?/u),
      ok: false,
    });
  });

  it("counts an upload until the API has answered it", async () => {
    const answer = Promise.withResolvers<{
      ok: true;
      uploadedCount: number;
    }>();

    mockUploadEpisodePages.mockReturnValueOnce(answer.promise);

    const pending = upload(
      pagesForm({
        pages: new File(["a"], "1.png", { type: "image/png" }),
        upload_mode: "pages",
      })
    );

    await vi.waitFor(() => expect(mockUploadEpisodePages).toHaveBeenCalled());

    expect(
      reserveUploadBytes(TENANT_ID, TENANT_UPLOADS_IN_FLIGHT_MAX_BYTES)
    ).toBeNull();

    answer.resolve({ ok: true, uploadedCount: 1 });

    const { response } = await pending;

    expect(response.status).toBe(200);

    const release = reserveUploadBytes(
      TENANT_ID,
      TENANT_UPLOADS_IN_FLIGHT_MAX_BYTES
    );

    expect(release).not.toBeNull();
    release?.();
  });

  it("stops counting an upload the API failed on", async () => {
    mockUploadEpisodePages.mockRejectedValueOnce(new Error("unreachable"));

    await expect(
      upload(
        pagesForm({
          pages: new File(["a"], "1.png", { type: "image/png" }),
          upload_mode: "pages",
        })
      )
    ).rejects.toThrow("unreachable");

    const release = reserveUploadBytes(
      TENANT_ID,
      TENANT_UPLOADS_IN_FLIGHT_MAX_BYTES
    );

    expect(release).not.toBeNull();
    release?.();
  });
});
