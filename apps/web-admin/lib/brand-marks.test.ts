import { TenantBrandMarkKind } from "@publira/api-client/admin/types";
import {
  BadRequestSchema,
  Code,
  ConnectError,
  ErrorInfoSchema,
} from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockVerifyAdminPageSession } = vi.hoisted(() => ({
  mockVerifyAdminPageSession: vi.fn(() =>
    Promise.resolve({ locale: "en" as const, tenantId: "TENANT001" })
  ),
}));

vi.mock("./admin-page-session", () => ({
  verifyAdminPageSession: mockVerifyAdminPageSession,
}));

const {
  mockCacheLife,
  mockCacheTag,
  mockDeleteTenantBrandMarkApi,
  mockGetSessionId,
  mockListTenantBrandMarksApi,
  mockUploadTenantBrandMarkApi,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockDeleteTenantBrandMarkApi: vi.fn(),
  mockGetSessionId: vi.fn(),
  mockListTenantBrandMarksApi: vi.fn(),
  mockUploadTenantBrandMarkApi: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

vi.mock("./session", () => ({
  getAccessToken: mockGetSessionId,
}));

vi.mock("@publira/api-client/admin/client", () => ({
  createAdminApiClient: () => ({
    brandMarks: {
      deleteTenantBrandMark: mockDeleteTenantBrandMarkApi,
      listTenantBrandMarks: mockListTenantBrandMarksApi,
      uploadTenantBrandMark: mockUploadTenantBrandMarkApi,
    },
  }),
}));

const acceptedAt = "2026-10-20T03:04:05Z";
const termsUrl = "https://example.com/brand/guidelines";

/** The API answer for a stored mark, as the console reads it. */
const storedMarkResponse = (
  kind: TenantBrandMarkKind,
  variantType: string,
  acceptedBy = "Example Admin"
) => ({
  mark: {
    imageUpdatedAt: acceptedAt,
    imageVariants: [
      {
        variantType,
        contentType: "image/png",
        fileSizeBytes: 2048n,
        height: 40,
        label: "original",
        url: `/images/tenants/media-1/${variantType}`,
        width: 120,
      },
    ],
    termsAcceptedAt: acceptedAt,
    kind,
    termsUrl,
  },
  termsAcceptedByUserName: acceptedBy,
  termsAcceptedByUserPublicId: acceptedBy ? "user-1" : "",
});

/** What the mapper has to produce from it. */
const storedMark = (
  kind: string,
  variantType: string,
  termsAcceptedByName = "Example Admin"
) => ({
  image: {
    updatedAt: acceptedAt,
    variants: [
      {
        variantType,
        contentType: "image/png",
        fileSizeBytes: 2048n,
        height: 40,
        label: "original",
        url: `/images/tenants/media-1/${variantType}`,
        width: 120,
      },
    ],
  },
  termsAcceptedAt: acceptedAt,
  kind,
  termsAcceptedByName,
  termsUrl,
});

describe("brand-marks", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("PUBLIRA_WEB_SERVICE_TOKEN", "service-token");
    mockGetSessionId.mockResolvedValue("session-token");
  });

  it("keys the uploaded marks by their kind under the screen's cache tag", async () => {
    mockListTenantBrandMarksApi.mockResolvedValueOnce({
      brandMarks: [
        storedMarkResponse(TenantBrandMarkKind.X_SHARE, "x_share"),
        storedMarkResponse(
          TenantBrandMarkKind.GOOGLE_SIGN_IN,
          "google_sign_in",
          ""
        ),
      ],
    });

    const { getTenantBrandMarks } = await import("./brand-marks");

    const result = await getTenantBrandMarks();

    expect(result).toEqual({
      marks: {
        google_sign_in: storedMark("google_sign_in", "google_sign_in", ""),
        x_share: storedMark("x_share", "x_share"),
      },
      ok: true,
    });
    expect(mockCacheTag).toHaveBeenCalledWith("tenant:TENANT001:brand-marks");
    expect(mockListTenantBrandMarksApi).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" } },
      expect.objectContaining({
        headers: { Authorization: "Bearer service-token" },
      })
    );
    expect(mockGetSessionId).not.toHaveBeenCalled();
  });

  // A kind added to the API before the console knows its name has no card to
  // land on, and a mark whose image did not arrive has nothing to show.
  it("leaves out a kind it does not know and a mark without an image", async () => {
    const withoutImage = storedMarkResponse(
      TenantBrandMarkKind.LINE_SHARE,
      "line_share"
    );

    mockListTenantBrandMarksApi.mockResolvedValueOnce({
      brandMarks: [
        // SAFETY: a kind a newer server can send, which this build's enum
        // does not name yet; the wire carries any number in the field.
        storedMarkResponse(99 as TenantBrandMarkKind, "future_mark"),
        { ...withoutImage, mark: { ...withoutImage.mark, imageVariants: [] } },
      ],
    });

    const { getTenantBrandMarks } = await import("./brand-marks");

    expect(await getTenantBrandMarks()).toEqual({
      marks: {},
      ok: true,
    });
  });

  it("confirms the operator of the screen's tenant before getTenantBrandMarks reads anything", async () => {
    const redirect = new Error("NEXT_REDIRECT");
    mockVerifyAdminPageSession.mockRejectedValueOnce(redirect);

    const { getTenantBrandMarks } = await import("./brand-marks");

    await expect(getTenantBrandMarks()).rejects.toBe(redirect);
    expect(mockListTenantBrandMarksApi).not.toHaveBeenCalled();
  });

  it("reports a failed read without caching it", async () => {
    mockListTenantBrandMarksApi.mockRejectedValueOnce(
      new ConnectError("unavailable", Code.Unavailable)
    );

    const { getTenantBrandMarks } = await import("./brand-marks");

    expect(await getTenantBrandMarks()).toMatchObject({
      ok: false,
    });
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("uploads with the guidelines it was given and their acceptance", async () => {
    mockUploadTenantBrandMarkApi.mockResolvedValueOnce({
      brandMark: storedMarkResponse(
        TenantBrandMarkKind.APP_STORE_BADGE,
        "app_store_badge"
      ),
    });

    const { uploadTenantBrandMark } = await import("./brand-marks");

    const imageData = new Uint8Array([1, 2, 3]);

    const result = await uploadTenantBrandMark(
      {
        imageContentType: "image/png",
        kind: "app_store_badge",
        tenantId: "TENANT001",
        imageData,
        termsUrl,
      },
      "en"
    );

    expect(result).toEqual({
      mark: storedMark("app_store_badge", "app_store_badge"),
      ok: true,
    });
    expect(mockUploadTenantBrandMarkApi).toHaveBeenCalledWith(
      {
        imageContentType: "image/png",
        kind: TenantBrandMarkKind.APP_STORE_BADGE,
        tenant: { tenantId: "TENANT001" },
        termsAccepted: true,
        imageData,
        termsUrl,
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("words an image the API could not read", async () => {
    mockUploadTenantBrandMarkApi.mockRejectedValueOnce(
      new ConnectError(
        "image: unknown format",
        Code.InvalidArgument,
        undefined,
        [
          {
            desc: BadRequestSchema,
            value: { fieldViolations: [{ field: "image_data" }] },
          },
        ]
      )
    );

    const { uploadTenantBrandMark } = await import("./brand-marks");

    expect(
      await uploadTenantBrandMark(
        {
          imageContentType: "image/png",
          imageData: new Uint8Array([1]),
          kind: "x_share",
          tenantId: "TENANT001",
          termsUrl,
        },
        "en"
      )
    ).toEqual({
      message:
        "The image could not be read. Choose a JPEG, PNG, or WebP image.",
      ok: false,
    });
  });

  it("words an upload the API refused for want of the acceptance", async () => {
    mockUploadTenantBrandMarkApi.mockRejectedValueOnce(
      new ConnectError(
        "terms not accepted",
        Code.FailedPrecondition,
        undefined,
        [
          {
            desc: ErrorInfoSchema,
            value: {
              domain: "publira",
              reason: "BRAND_MARK_TERMS_NOT_ACCEPTED",
            },
          },
        ]
      )
    );

    const { uploadTenantBrandMark } = await import("./brand-marks");

    expect(
      await uploadTenantBrandMark(
        {
          imageContentType: "image/png",
          imageData: new Uint8Array([1]),
          kind: "x_share",
          tenantId: "TENANT001",
          termsUrl,
        },
        "en"
      )
    ).toEqual({
      message: "Accept the owner's guidelines before you upload the mark.",
      ok: false,
    });
  });

  it("deletes the mark of the kind it was given", async () => {
    mockDeleteTenantBrandMarkApi.mockResolvedValueOnce({});

    const { deleteTenantBrandMark } = await import("./brand-marks");

    expect(
      await deleteTenantBrandMark("TENANT001", "google_play_badge", "en")
    ).toEqual({ mark: null, ok: true });
    expect(mockDeleteTenantBrandMarkApi).toHaveBeenCalledWith(
      {
        kind: TenantBrandMarkKind.GOOGLE_PLAY_BADGE,
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });
});
