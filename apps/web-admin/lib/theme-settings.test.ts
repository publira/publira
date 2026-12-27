import {
  BadRequestSchema,
  Code,
  ConnectError,
} from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getMessagesFor } from "./messages";
import type { AdminMessageAccessor } from "./messages";
import {
  settingsFieldViolation,
  unstructuredSettingsError,
} from "./settings-error.test-helpers";
import type { TenantBrandingImageKind } from "./tenant-branding-image";

const {
  mockCacheLife,
  mockCacheTag,
  mockDeleteTenantDarkThemeApi,
  mockDeleteTenantIconApi,
  mockDeleteTenantLogoApi,
  mockDeleteTenantSignInImageApi,
  mockGetSessionId,
  mockGetTenantDarkThemeApi,
  mockGetTenantThemeApi,
  mockUploadTenantIconApi,
  mockUploadTenantLogoApi,
  mockUploadTenantSignInImageApi,
  mockUpsertTenantDarkThemeApi,
  mockUpsertTenantThemeApi,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockDeleteTenantDarkThemeApi: vi.fn(),
  mockDeleteTenantIconApi: vi.fn(),
  mockDeleteTenantLogoApi: vi.fn(),
  mockDeleteTenantSignInImageApi: vi.fn(),
  mockGetSessionId: vi.fn(),
  mockGetTenantDarkThemeApi: vi.fn(),
  mockGetTenantThemeApi: vi.fn(),
  mockUploadTenantIconApi: vi.fn(),
  mockUploadTenantLogoApi: vi.fn(),
  mockUploadTenantSignInImageApi: vi.fn(),
  mockUpsertTenantDarkThemeApi: vi.fn(),
  mockUpsertTenantThemeApi: vi.fn(),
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
    theme: {
      deleteTenantDarkTheme: mockDeleteTenantDarkThemeApi,
      deleteTenantIcon: mockDeleteTenantIconApi,
      deleteTenantLogo: mockDeleteTenantLogoApi,
      deleteTenantSignInImage: mockDeleteTenantSignInImageApi,
      getTenantDarkTheme: mockGetTenantDarkThemeApi,
      getTenantTheme: mockGetTenantThemeApi,
      uploadTenantIcon: mockUploadTenantIconApi,
      uploadTenantLogo: mockUploadTenantLogoApi,
      uploadTenantSignInImage: mockUploadTenantSignInImageApi,
      upsertTenantDarkTheme: mockUpsertTenantDarkThemeApi,
      upsertTenantTheme: mockUpsertTenantThemeApi,
    },
  }),
}));

const brandingImageUpdatedAt = "2026-08-19T00:00:00.000Z";

/**
 * `file_size_bytes` is an int64, so the wire value is a `bigint` and the mapper
 * is what narrows it. A fixture that already held a `number` on both sides
 * never ran that conversion. (`BigInt(...)` rather than `1024n`: the app's
 * TypeScript target is ES2017, which has no bigint literal.)
 */
const brandingImageFileSizeBytes = 1024n;

const brandingVariant = (variantType: string) => ({
  variantType,
  contentType: "image/png",
  height: 64,
  label: "original",
  width: 64,
});

/** The API answer for a stored branding image, with the URL the server built. */
const storedImageResponse = (url: string, variantType: string) => ({
  updatedAt: brandingImageUpdatedAt,
  variants: [
    {
      ...brandingVariant(variantType),
      fileSizeBytes: brandingImageFileSizeBytes,
      url,
    },
  ],
});

/**
 * What the mapper has to produce from it: the same fields, the file size
 * included, since the mapper carries the `int64` through as it came.
 */
const storedImage = storedImageResponse;

const fullTheme = {
  accentColor: "#e3e9f5",
  accentForegroundColor: "#22407a",
  backgroundColor: "#f5f5f2",
  borderColor: "#d6d6d0",
  cardColor: "#ffffff",
  cardForegroundColor: "#1f1d1a",
  destructiveColor: "#8f1d1d",
  destructiveForegroundColor: "#ffffff",
  foregroundColor: "#1f1d1a",
  infoColor: "#2f5d8a",
  infoForegroundColor: "#ffffff",
  inputColor: "#cfcfc8",
  mutedColor: "#e8e8e3",
  mutedForegroundColor: "#5f5e59",
  popoverColor: "#ffffff",
  popoverForegroundColor: "#1f1d1a",
  primaryColor: "#2b4c8c",
  primaryForegroundColor: "#ffffff",
  ringColor: "#2b4c8c",
  sansFontFamily: "",
  secondaryColor: "#c63d17",
  secondaryForegroundColor: "#ffffff",
  serifFontFamily: "",
  successColor: "#2a6b3f",
  successForegroundColor: "#ffffff",
  surfaceColor: "#fafaf8",
  surfaceForegroundColor: "#1f1d1a",
  warningColor: "#8a5a0b",
  warningForegroundColor: "#ffffff",
};

const {
  sansFontFamily: _sans,
  serifFontFamily: _serif,
  ...fullColors
} = fullTheme;

const darkColors = {
  ...fullColors,
  backgroundColor: "#1f1d1a",
  foregroundColor: "#f5f5f2",
};

/** What is each branding image's own on the way to the API and back. */
const brandingImages: {
  deleteApi: typeof mockDeleteTenantIconApi;
  deleteFailed: string;
  kind: TenantBrandingImageKind;
  /** The request `uploadTenantBrandingImage` has to build for this image. */
  request: (data: Uint8Array) => Record<string, string | Uint8Array>;
  rejected: string;
  rejectedField: string;
  /** The theme the API answers once the image is stored. */
  theme: (stored: ReturnType<typeof storedImageResponse>) => object;
  uploadApi: typeof mockUploadTenantIconApi;
  uploadFailed: string;
}[] = [
  {
    deleteApi: mockDeleteTenantIconApi,
    deleteFailed: "Could not delete the icon. Please try again later.",
    kind: "icon",
    rejected:
      "The image could not be read. Choose a JPEG, PNG, or WebP of at least 32×32px.",
    rejectedField: "icon_data",
    request: (data) => ({ iconContentType: "image/png", iconData: data }),
    theme: (stored) => ({
      iconImageUpdatedAt: stored.updatedAt,
      iconImageVariants: stored.variants,
    }),
    uploadApi: mockUploadTenantIconApi,
    uploadFailed: "Could not upload the icon. Please try again later.",
  },
  {
    deleteApi: mockDeleteTenantLogoApi,
    deleteFailed: "Could not delete the logo. Please try again later.",
    kind: "logo",
    rejected:
      "The image could not be read. Choose a JPEG, PNG, or WebP of at least 32px on each side.",
    rejectedField: "logo_data",
    request: (data) => ({ logoContentType: "image/png", logoData: data }),
    theme: (stored) => ({
      logoImageUpdatedAt: stored.updatedAt,
      logoImageVariants: stored.variants,
    }),
    uploadApi: mockUploadTenantLogoApi,
    uploadFailed: "Could not upload the logo. Please try again later.",
  },
  {
    deleteApi: mockDeleteTenantSignInImageApi,
    deleteFailed: "Could not delete the sign-in image. Please try again later.",
    kind: "sign_in_image",
    rejected:
      "The image could not be read. Choose a JPEG, PNG, or WebP whose shorter side is at least 512px.",
    rejectedField: "image_data",
    request: (data) => ({ imageContentType: "image/png", imageData: data }),
    theme: (stored) => ({
      signInImageUpdatedAt: stored.updatedAt,
      signInImageVariants: stored.variants,
    }),
    uploadApi: mockUploadTenantSignInImageApi,
    uploadFailed: "Could not upload the sign-in image. Please try again later.",
  },
];

describe.each(brandingImages)("the $kind of the theme", (branding) => {
  const { kind } = branding;
  const stored = storedImageResponse("/images/tenants/stored-1", kind);

  const upload = async (imageData = new Uint8Array([1, 2, 3])) => {
    const { uploadTenantBrandingImage } = await import("./theme-settings");

    return uploadTenantBrandingImage(
      { imageData, kind, imageContentType: "image/png", tenantId: "TENANT001" },
      "en"
    );
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetSessionId.mockResolvedValue("session-token");
  });

  it("is read with its variants when one is set", async () => {
    mockGetTenantThemeApi.mockResolvedValueOnce({
      theme: { ...fullTheme, ...branding.theme(stored) },
    });

    const { getTenantThemeSettings } = await import("./theme-settings");

    await expect(getTenantThemeSettings("TENANT001", "en")).resolves.toEqual({
      images: {
        icon: null,
        logo: null,
        sign_in_image: null,
        [kind]: storedImage("/images/tenants/stored-1", kind),
      },
      ok: true,
      theme: fullTheme,
    });
  });

  it("returns its variants once it is uploaded", async () => {
    branding.uploadApi.mockResolvedValueOnce({
      theme: { ...fullTheme, ...branding.theme(stored) },
    });

    const imageData = new Uint8Array([1, 2, 3]);

    await expect(upload(imageData)).resolves.toEqual({
      image: storedImage("/images/tenants/stored-1", kind),
      ok: true,
    });
    expect(branding.uploadApi).toHaveBeenCalledWith(
      { ...branding.request(imageData), tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("returns no variants once it is removed", async () => {
    branding.deleteApi.mockResolvedValueOnce({ theme: fullTheme });

    const { deleteTenantBrandingImage } = await import("./theme-settings");

    await expect(
      deleteTenantBrandingImage("TENANT001", kind, "en")
    ).resolves.toEqual({ image: null, ok: true });
    expect(branding.deleteApi).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("words a rejected image with the size the screen asks for", async () => {
    branding.uploadApi.mockRejectedValueOnce(
      new ConnectError(
        "the image is too small",
        Code.InvalidArgument,
        undefined,
        [
          {
            desc: BadRequestSchema,
            value: {
              fieldViolations: [{ field: branding.rejectedField }],
            },
          },
        ]
      )
    );

    await expect(upload()).resolves.toEqual({
      message: branding.rejected,
      ok: false,
    });
  });

  it("does not pass the untranslated server message through when the image is rejected", async () => {
    branding.uploadApi.mockRejectedValueOnce(
      new ConnectError("the image is too small", Code.InvalidArgument)
    );

    const result = await upload();

    expect(result.ok).toBe(false);

    if (!result.ok) {
      expect(result.message).not.toContain("the image is too small");
    }
  });

  it("says which image could not be written when the API refuses the state it is in", async () => {
    const refusal = new ConnectError(
      "precondition failed",
      Code.FailedPrecondition
    );

    branding.uploadApi.mockRejectedValueOnce(refusal);
    branding.deleteApi.mockRejectedValueOnce(refusal);

    const { deleteTenantBrandingImage } = await import("./theme-settings");

    await expect(upload()).resolves.toEqual({
      message: branding.uploadFailed,
      ok: false,
    });
    await expect(
      deleteTenantBrandingImage("TENANT001", kind, "en")
    ).resolves.toEqual({ message: branding.deleteFailed, ok: false });
  });
});

describe("theme-settings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetSessionId.mockResolvedValue("session-token");
  });

  it("localizes an unstructured refusal when loading the settings", async () => {
    mockGetTenantThemeApi.mockRejectedValueOnce(
      unstructuredSettingsError(Code.InvalidArgument)
    );

    const { getTenantThemeSettings } = await import("./theme-settings");
    const t = await getMessagesFor("ja");

    await expect(
      getTenantThemeSettings("TENANT001", "ja")
    ).resolves.toMatchObject({
      message: t("errors.rpc.invalid-argument"),
      ok: false,
    });
  });

  it("returns the settings on a successful theme fetch", async () => {
    mockGetTenantThemeApi.mockResolvedValueOnce({ theme: fullTheme });

    const { getTenantThemeSettings } = await import("./theme-settings");

    const result = await getTenantThemeSettings("TENANT001", "en");

    expect(result).toEqual({
      images: { icon: null, logo: null, sign_in_image: null },
      ok: true,
      theme: fullTheme,
    });

    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT001:theme-settings"
    );
    expect(mockGetTenantThemeApi).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(mockCacheLife).not.toHaveBeenCalled();
  });

  it("returns an error when there is no session", async () => {
    mockGetSessionId.mockResolvedValue("");

    const { getTenantThemeSettings } = await import("./theme-settings");

    const result = await getTenantThemeSettings("TENANT001", "en");

    expect(result).toEqual({
      message: "Your session is no longer valid. Please sign in again.",
      ok: false,
      requiresSignIn: true,
    });
    expect(mockGetTenantThemeApi).not.toHaveBeenCalled();
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("returns an error when the theme fetch fails", async () => {
    mockGetTenantThemeApi.mockRejectedValueOnce(
      new ConnectError("theme unavailable", Code.Unavailable)
    );

    const { getTenantThemeSettings } = await import("./theme-settings");

    const result = await getTenantThemeSettings("TENANT001", "en");

    expect(result).toMatchObject({ ok: false, requiresSignIn: false });
    expect(result).not.toHaveProperty("theme");
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  // The cache fill itself must not throw, or the request fails before any
  // boundary can render; the exported read throws once outside the scope.
  it("throws an error it cannot classify only outside the cache scope", async () => {
    mockGetTenantThemeApi.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    const { getTenantThemeSettings } = await import("./theme-settings");

    await expect(getTenantThemeSettings("TENANT001", "en")).rejects.toThrow(
      Error
    );
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it.each([
    [
      "invalid hex color",
      settingsFieldViolation("theme.primary_color", "THEME_HEX_COLOR_INVALID"),
      (t: AdminMessageAccessor) =>
        t("admin.settings.theme.validation.hex_color"),
    ],
    [
      "insufficient contrast",
      settingsFieldViolation("theme.background_color", "THEME_COLOR_CONTRAST"),
      (t: AdminMessageAccessor) =>
        t("admin.settings.theme.validation.contrast_summary"),
    ],
    [
      "invalid serif font",
      settingsFieldViolation("theme.serif_font_family"),
      (t: AdminMessageAccessor) =>
        t("admin.settings.theme.validation.font_family"),
    ],
    [
      "invalid sans font",
      settingsFieldViolation("theme.sans_font_family"),
      (t: AdminMessageAccessor) =>
        t("admin.settings.theme.validation.font_family"),
    ],
    [
      "missing palette",
      settingsFieldViolation("theme"),
      (t: AdminMessageAccessor) =>
        t("admin.settings.theme.validation.palette_required"),
    ],
    [
      "legacy color field violation",
      settingsFieldViolation("theme.background_color"),
      (t: AdminMessageAccessor) => t("errors.rpc.invalid-argument"),
    ],
    [
      "unstructured validation",
      unstructuredSettingsError(Code.InvalidArgument),
      (t: AdminMessageAccessor) => t("errors.rpc.invalid-argument"),
    ],
  ] as const)(
    "localizes a refused light theme save for %s",
    async (_name, error, message) => {
      mockUpsertTenantThemeApi.mockRejectedValueOnce(error);

      const { updateTenantThemeSettings } = await import("./theme-settings");

      const t = await getMessagesFor("ja");

      await expect(
        updateTenantThemeSettings({ ...fullTheme, tenantId: "TENANT001" }, "ja")
      ).resolves.toEqual({ message: message(t), ok: false });
    }
  );

  it("returns the saved theme on a successful update", async () => {
    const updatedTheme = { ...fullTheme, primaryColor: "#1f6570" };
    mockUpsertTenantThemeApi.mockResolvedValueOnce({ theme: updatedTheme });

    const { updateTenantThemeSettings } = await import("./theme-settings");

    const result = await updateTenantThemeSettings(
      {
        ...updatedTheme,
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(result).toEqual({
      images: { icon: null, logo: null, sign_in_image: null },
      ok: true,
      theme: updatedTheme,
    });
  });

  it("treats a variant with no dimensions as unset", async () => {
    // The preview lays the image out from the width and height it was saved
    // with, so letting a variant through without them would render an
    // invisible 0x0 image. Such a variant counts as unset.
    const stored = storedImageResponse("/images/tenants/icon-1", "icon");
    mockGetTenantThemeApi.mockResolvedValueOnce({
      theme: {
        ...fullTheme,
        iconImageUpdatedAt: stored.updatedAt,
        iconImageVariants: [{ ...stored.variants[0], height: 0, width: 0 }],
      },
    });

    const { getTenantThemeSettings } = await import("./theme-settings");

    const result = await getTenantThemeSettings("TENANT001", "en");

    expect(result).toEqual({
      images: { icon: null, logo: null, sign_in_image: null },
      ok: true,
      theme: fullTheme,
    });
  });

  it("returns the variants of the shell logo when one is set", async () => {
    const stored = storedImageResponse("/images/tenants/logo-1", "logo");
    mockGetTenantThemeApi.mockResolvedValueOnce({
      theme: {
        ...fullTheme,
        logoImageUpdatedAt: stored.updatedAt,
        logoImageVariants: stored.variants,
      },
    });

    const { getTenantThemeLogo } = await import("./theme-settings");

    await expect(getTenantThemeLogo("TENANT001", "en")).resolves.toEqual(
      storedImage("/images/tenants/logo-1", "logo")
    );
  });

  it("gives null for the shell logo when none is set", async () => {
    mockGetTenantThemeApi.mockResolvedValueOnce({ theme: fullTheme });

    const { getTenantThemeLogo } = await import("./theme-settings");

    await expect(getTenantThemeLogo("TENANT001", "en")).resolves.toBeNull();
  });

  it("falls back to null for the shell logo when the theme fetch fails", async () => {
    mockGetTenantThemeApi.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    const { getTenantThemeLogo } = await import("./theme-settings");

    await expect(getTenantThemeLogo("TENANT001", "en")).resolves.toBeNull();
  });

  it("returns null for a tenant with no dark palette", async () => {
    mockGetTenantDarkThemeApi.mockResolvedValueOnce({});

    const { getTenantDarkThemeSettings } = await import("./theme-settings");

    await expect(
      getTenantDarkThemeSettings("TENANT001", "en")
    ).resolves.toEqual({ darkTheme: null, ok: true });
    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT001:theme-settings"
    );
    expect(mockGetTenantDarkThemeApi).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("returns the colors of a saved dark palette", async () => {
    mockGetTenantDarkThemeApi.mockResolvedValueOnce({
      darkTheme: { ...darkColors, primaryColor: "#8FB0F0" },
    });

    const { getTenantDarkThemeSettings } = await import("./theme-settings");

    await expect(
      getTenantDarkThemeSettings("TENANT001", "en")
    ).resolves.toEqual({
      darkTheme: { ...darkColors, primaryColor: "#8fb0f0" },
      ok: true,
    });
  });

  it("reports a dark palette read the API refuses as a failed read", async () => {
    mockGetTenantDarkThemeApi.mockRejectedValueOnce(
      new ConnectError("theme unavailable", Code.Unavailable)
    );

    const { getTenantDarkThemeSettings } = await import("./theme-settings");

    const result = await getTenantDarkThemeSettings("TENANT001", "en");

    expect(result).toMatchObject({ ok: false, requiresSignIn: false });
    expect(result).not.toHaveProperty("unexpected");
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("throws a dark palette read it cannot classify only outside the cache scope", async () => {
    mockGetTenantDarkThemeApi.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    const { getTenantDarkThemeSettings } = await import("./theme-settings");

    await expect(getTenantDarkThemeSettings("TENANT001", "en")).rejects.toThrow(
      Error
    );
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("asks for a sign-in when the dark palette is read without a session", async () => {
    mockGetSessionId.mockResolvedValue("");

    const { getTenantDarkThemeSettings } = await import("./theme-settings");

    await expect(
      getTenantDarkThemeSettings("TENANT001", "en")
    ).resolves.toEqual({
      message: "Your session is no longer valid. Please sign in again.",
      ok: false,
      requiresSignIn: true,
    });
    expect(mockGetTenantDarkThemeApi).not.toHaveBeenCalled();
  });

  it("sends the dark palette's colors and returns the ones stored", async () => {
    mockUpsertTenantDarkThemeApi.mockResolvedValueOnce({
      darkTheme: darkColors,
    });

    const { updateTenantDarkThemeSettings } = await import("./theme-settings");

    const result = await updateTenantDarkThemeSettings(
      { ...darkColors, tenantId: "TENANT001" },
      "en"
    );

    expect(result).toEqual({ darkTheme: darkColors, ok: true });
    expect(mockUpsertTenantDarkThemeApi).toHaveBeenCalledWith(
      { darkTheme: darkColors, tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it.each([
    [
      "invalid hex color",
      settingsFieldViolation(
        "dark_theme.primary_color",
        "THEME_HEX_COLOR_INVALID"
      ),
      (t: AdminMessageAccessor) =>
        t("admin.settings.theme.validation.hex_color"),
    ],
    [
      "insufficient contrast",
      settingsFieldViolation(
        "dark_theme.background_color",
        "THEME_COLOR_CONTRAST"
      ),
      (t: AdminMessageAccessor) =>
        t("admin.settings.theme.validation.contrast_summary"),
    ],
    [
      "missing palette",
      settingsFieldViolation("dark_theme"),
      (t: AdminMessageAccessor) =>
        t("admin.settings.theme.validation.palette_required"),
    ],
  ] as const)(
    "localizes a refused dark palette save for %s",
    async (_name, error, message) => {
      mockUpsertTenantDarkThemeApi.mockRejectedValueOnce(error);

      const { updateTenantDarkThemeSettings } =
        await import("./theme-settings");

      const t = await getMessagesFor("ja");

      await expect(
        updateTenantDarkThemeSettings(
          { ...darkColors, tenantId: "TENANT001" },
          "ja"
        )
      ).resolves.toEqual({ message: message(t), ok: false });
    }
  );

  it("returns no dark palette once it is deleted", async () => {
    mockDeleteTenantDarkThemeApi.mockResolvedValueOnce({});

    const { deleteTenantDarkThemeSettings } = await import("./theme-settings");

    await expect(
      deleteTenantDarkThemeSettings("TENANT001", "en")
    ).resolves.toEqual({ darkTheme: null, ok: true });
    expect(mockDeleteTenantDarkThemeApi).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });
});
