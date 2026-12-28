import { DEFAULT_TENANT_THEME_COLORS } from "@publira/utils/theme-css-variables";
import type { TenantThemeColors } from "@publira/utils/theme-css-variables";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  endSessionOnce,
  expectSignInRedirect,
} from "#lib/auth-session.testing";

import { BRAND_MARK_GUIDELINE_URLS } from "./brand-mark-guidelines";

const {
  mockAssertSameOrigin,
  mockDeleteTenantBrandMark,
  mockDeleteTenantBrandingImage,
  mockDeleteTenantDarkThemeSettings,
  mockGetAccessToken,
  mockUpdateTag,
  mockUpdateTenantDarkThemeSettings,
  mockUpdateTenantThemeSettings,
  mockUploadTenantBrandingImage,
  mockUploadTenantBrandMark,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockDeleteTenantBrandMark: vi.fn(),
  mockDeleteTenantBrandingImage: vi.fn(),
  mockDeleteTenantDarkThemeSettings: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockUpdateTag: vi.fn(),
  mockUpdateTenantDarkThemeSettings: vi.fn(),
  mockUpdateTenantThemeSettings: vi.fn(),
  mockUploadTenantBrandingImage: vi.fn(),
  mockUploadTenantBrandMark: vi.fn(),
}));

vi.mock("next/headers", async () => {
  const { requestWithoutSession } = await import("#lib/auth-session.testing");

  return requestWithoutSession;
});

vi.mock("#lib/locale", () => ({
  getAdminLocale: () => Promise.resolve("en"),
}));

vi.mock("next/cache", () => ({
  updateTag: mockUpdateTag,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("#lib/brand-marks", () => ({
  BRAND_MARK_KINDS: [
    "x_share",
    "line_share",
    "app_store_badge",
    "google_play_badge",
    "apple_sign_in",
    "google_sign_in",
  ],
  deleteTenantBrandMark: mockDeleteTenantBrandMark,
  tenantBrandMarksCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:brand-marks`,
  uploadTenantBrandMark: mockUploadTenantBrandMark,
}));

vi.mock("#lib/theme-settings", () => ({
  deleteTenantBrandingImage: mockDeleteTenantBrandingImage,
  deleteTenantDarkThemeSettings: mockDeleteTenantDarkThemeSettings,
  tenantThemeCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:theme-settings`,
  updateTenantDarkThemeSettings: mockUpdateTenantDarkThemeSettings,
  updateTenantThemeSettings: mockUpdateTenantThemeSettings,
  uploadTenantBrandingImage: mockUploadTenantBrandingImage,
}));

const TENANT_ID = "018f1010-0001-7000-8000-000000000001";

const NOT_A_TENANT = "tenant_id is missing or is not a tenant id";

const textFormData = (values: Record<string, string>): FormData => {
  const formData = new FormData();

  for (const [name, value] of Object.entries(values)) {
    formData.set(name, value);
  }

  return formData;
};

const themeFormData = (
  colors = DEFAULT_TENANT_THEME_COLORS,
  fontFamilies?: { sansFontFamily: string; serifFontFamily: string }
): FormData =>
  textFormData({
    tenant_id: TENANT_ID,
    ...Object.fromEntries(
      Object.entries(colors).map(([key, value]) => [
        key.replaceAll(/[A-Z]/gu, (character) => `_${character.toLowerCase()}`),
        value,
      ])
    ),
    sans_font_family: fontFamilies?.sansFontFamily ?? "",
    serif_font_family: fontFamilies?.serifFontFamily ?? "",
  });

// Evaluating the Actions' module graph for the first time takes far longer than
// any test's own work, so it is paid here rather than inside one test's timeout.
beforeAll(async () => {
  await import("./actions");
});

/** The error a ground and the primary color set as text on it get. */
const primaryOn = (ground: string, ratio: string) =>
  `The contrast ratio between ${ground} and Primary color must be at least 4.5:1 (currently ${ratio}:1).`;

describe("updateTenantThemeSettingsAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("keeps a low-contrast color pair out of the API and shows the reason on both fields", async () => {
    const { updateTenantThemeSettingsAction } = await import("./actions");

    const result = await updateTenantThemeSettingsAction(
      null,
      themeFormData({
        ...DEFAULT_TENANT_THEME_COLORS,
        primaryForegroundColor: DEFAULT_TENANT_THEME_COLORS.primaryColor,
      })
    );

    const message =
      "The contrast ratio between Primary color and Primary text color must be at least 4.5:1 (currently 1.00:1).";

    expect(result).toEqual({
      fieldErrors: {
        primary_color: message,
        primary_foreground_color: message,
      },
      message: "Check these color pairs so the text stays readable.",
      ok: false,
    });
    expect(mockUpdateTenantThemeSettings).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("refuses a primary color unreadable as a link on the grounds it is set on, though its own text reads on it", async () => {
    const { updateTenantThemeSettingsAction } = await import("./actions");

    const result = await updateTenantThemeSettingsAction(
      null,
      themeFormData({
        ...DEFAULT_TENANT_THEME_COLORS,
        primaryColor: "#ffe680",
        primaryForegroundColor: "#000000",
      })
    );

    expect(result).toEqual({
      fieldErrors: {
        background_color: primaryOn("Background color", "1.14"),
        card_color: primaryOn("Card color", "1.24"),
        popover_color: primaryOn("Popover color", "1.24"),
        primary_color: primaryOn("Background color", "1.14"),
        surface_color: primaryOn("Surface color", "1.19"),
      },
      message: "Check these color pairs so the text stays readable.",
      ok: false,
    });
    expect(mockUpdateTenantThemeSettings).not.toHaveBeenCalled();
  });

  it("saves the default colors", async () => {
    mockUpdateTenantThemeSettings.mockResolvedValueOnce({
      icon: null,
      logo: null,
      ok: true,
      signInImage: null,
      theme: DEFAULT_TENANT_THEME_COLORS,
    });

    const { updateTenantThemeSettingsAction } = await import("./actions");

    const result = await updateTenantThemeSettingsAction(null, themeFormData());

    expect(result).toEqual({
      message: "The theme was saved.",
      ok: true,
      theme: DEFAULT_TENANT_THEME_COLORS,
    });
    expect(mockUpdateTenantThemeSettings).toHaveBeenCalledWith(
      {
        ...DEFAULT_TENANT_THEME_COLORS,
        sansFontFamily: "",
        serifFontFamily: "",
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${TENANT_ID}:site`);
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:theme-settings`
    );
  });

  it("refuses a color posted as a file beside its own field", async () => {
    const formData = themeFormData();
    formData.set("primary_color", new File(["#000000"], "color.txt"));

    const { updateTenantThemeSettingsAction } = await import("./actions");
    const result = await updateTenantThemeSettingsAction(null, formData);

    expect(result).toEqual({
      fieldErrors: { primary_color: "Enter a color in #RRGGBB form." },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockUpdateTenantThemeSettings).not.toHaveBeenCalled();
  });

  it("refuses a tenant ID posted as a file", async () => {
    const formData = themeFormData();
    formData.set("tenant_id", new File([TENANT_ID], "tenant.txt"));

    const { updateTenantThemeSettingsAction } = await import("./actions");
    await expect(
      updateTenantThemeSettingsAction(null, formData)
    ).rejects.toThrow(NOT_A_TENANT);
    expect(mockUpdateTenantThemeSettings).not.toHaveBeenCalled();
  });

  it("keeps an unsafe font family out of the API", async () => {
    const { updateTenantThemeSettingsAction } = await import("./actions");

    const result = await updateTenantThemeSettingsAction(
      null,
      themeFormData(DEFAULT_TENANT_THEME_COLORS, {
        sansFontFamily: "Noto Sans, sans-serif",
        serifFontFamily: "Noto Serif; color: red",
      })
    );

    expect(result).toMatchObject({
      fieldErrors: {
        serif_font_family:
          "Enter a comma-separated list of font family names only.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockUpdateTenantThemeSettings).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

/** A dark palette that passes the contrast check: the development seed's. */
const DARK_COLORS = {
  accentColor: "#1e2a42",
  accentForegroundColor: "#c3d2f0",
  backgroundColor: "#171614",
  borderColor: "#3a3934",
  cardColor: "#23221f",
  cardForegroundColor: "#ecebe6",
  destructiveColor: "#e87a7a",
  destructiveForegroundColor: "#2b0707",
  foregroundColor: "#ecebe6",
  infoColor: "#84acd8",
  infoForegroundColor: "#0b1a2b",
  inputColor: "#46453f",
  mutedColor: "#2b2a26",
  mutedForegroundColor: "#aaa8a1",
  popoverColor: "#23221f",
  popoverForegroundColor: "#ecebe6",
  primaryColor: "#8ea9e0",
  primaryForegroundColor: "#0f1d3a",
  ringColor: "#8ea9e0",
  secondaryColor: "#ea7a52",
  secondaryForegroundColor: "#220902",
  successColor: "#7cc796",
  successForegroundColor: "#0b2414",
  surfaceColor: "#1d1c19",
  surfaceForegroundColor: "#ecebe6",
  warningColor: "#e3b264",
  warningForegroundColor: "#2a1a02",
} satisfies TenantThemeColors;

describe("updateTenantDarkThemeAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("saves the colors alone and revalidates the public site and the screen", async () => {
    mockUpdateTenantDarkThemeSettings.mockResolvedValueOnce({
      darkTheme: DARK_COLORS,
      ok: true,
    });

    const { updateTenantDarkThemeAction } = await import("./actions");

    const result = await updateTenantDarkThemeAction(
      null,
      themeFormData(DARK_COLORS)
    );

    expect(result).toEqual({
      darkTheme: DARK_COLORS,
      message: "The dark palette was saved.",
      ok: true,
    });
    // The dark palette has no typefaces, so the posted stacks are not sent.
    expect(mockUpdateTenantDarkThemeSettings).toHaveBeenCalledWith(
      { ...DARK_COLORS, tenantId: TENANT_ID },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${TENANT_ID}:site`);
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:theme-settings`
    );
  });

  it("holds the dark palette to the light palette's contrast check", async () => {
    const { updateTenantDarkThemeAction } = await import("./actions");

    const result = await updateTenantDarkThemeAction(
      null,
      themeFormData({ ...DARK_COLORS, foregroundColor: "#2a2825" })
    );

    expect(result).toMatchObject({
      fieldErrors: {
        background_color: expect.stringContaining(
          "Background color and Text color"
        ),
        foreground_color: expect.stringContaining(
          "Background color and Text color"
        ),
      },
      message: "Check these color pairs so the text stays readable.",
      ok: false,
    });
    expect(mockUpdateTenantDarkThemeSettings).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("keeps a color that is not #RRGGBB out of the API", async () => {
    const { updateTenantDarkThemeAction } = await import("./actions");

    const result = await updateTenantDarkThemeAction(
      null,
      themeFormData({ ...DARK_COLORS, primaryColor: "blue" })
    );

    expect(result).toMatchObject({
      fieldErrors: { primary_color: "Enter a color in #RRGGBB form." },
      ok: false,
    });
    expect(mockUpdateTenantDarkThemeSettings).not.toHaveBeenCalled();
  });

  it("leaves the cache alone when the save fails", async () => {
    mockUpdateTenantDarkThemeSettings.mockResolvedValueOnce({
      message: "Could not save the dark palette. Please try again later.",
      ok: false,
    });

    const { updateTenantDarkThemeAction } = await import("./actions");

    const result = await updateTenantDarkThemeAction(
      null,
      themeFormData(DARK_COLORS)
    );

    expect(result).toEqual({
      message: "Could not save the dark palette. Please try again later.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("refuses a tenant ID posted as a file", async () => {
    const formData = themeFormData(DARK_COLORS);
    formData.set("tenant_id", new File([TENANT_ID], "tenant.txt"));

    const { updateTenantDarkThemeAction } = await import("./actions");

    await expect(updateTenantDarkThemeAction(null, formData)).rejects.toThrow(
      NOT_A_TENANT
    );
    expect(mockUpdateTenantDarkThemeSettings).not.toHaveBeenCalled();
  });
});

describe("deleteTenantDarkThemeAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("deletes the dark palette and revalidates the public site and the screen", async () => {
    mockDeleteTenantDarkThemeSettings.mockResolvedValueOnce({
      darkTheme: null,
      ok: true,
    });

    const { deleteTenantDarkThemeAction } = await import("./actions");

    const result = await deleteTenantDarkThemeAction(
      null,
      textFormData({ tenant_id: TENANT_ID })
    );

    expect(result).toEqual({
      darkTheme: null,
      message: "The dark palette was deleted.",
      ok: true,
    });
    expect(mockDeleteTenantDarkThemeSettings).toHaveBeenCalledWith(
      TENANT_ID,
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${TENANT_ID}:site`);
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:theme-settings`
    );
  });

  it("does not call the API without a tenant", async () => {
    const { deleteTenantDarkThemeAction } = await import("./actions");

    await expect(
      deleteTenantDarkThemeAction(null, textFormData({}))
    ).rejects.toThrow(NOT_A_TENANT);
    expect(mockDeleteTenantDarkThemeSettings).not.toHaveBeenCalled();
  });

  it("refuses a tenant ID posted as a file", async () => {
    const formData = new FormData();
    formData.set("tenant_id", new File([TENANT_ID], "tenant.txt"));

    const { deleteTenantDarkThemeAction } = await import("./actions");

    await expect(deleteTenantDarkThemeAction(null, formData)).rejects.toThrow(
      NOT_A_TENANT
    );
    expect(mockDeleteTenantDarkThemeSettings).not.toHaveBeenCalled();
  });
});

const brandingImageFormData = (
  values: Record<string, string>,
  file?: File
): FormData => {
  const formData = textFormData({ tenant_id: TENANT_ID, ...values });

  if (file) {
    formData.set("image", file);
  }

  return formData;
};

const storedImage = (url: string) => ({
  updatedAt: "2026-08-19T00:00:00.000Z",
  variants: [
    {
      url,
      contentType: "image/png",
      fileSizeBytes: 1024n,
      height: 64,
      label: "original",
      variantType: "icon",
      width: 64,
    },
  ],
});

const pngFile = () =>
  new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "icon.png", {
    type: "image/png",
  });

/** Only the reported size matters to the schema, so the bytes stay cheap. */
const oversizedPngFile = () => {
  const file = pngFile();
  Object.defineProperty(file, "size", { value: 10 * 1024 * 1024 + 1 });

  return file;
};

const brandingImages = [
  {
    deleted: "The logo was deleted.",
    kind: "logo",
    saved: "The logo was saved.",
  },
  {
    deleted: "The icon was deleted.",
    kind: "icon",
    saved: "The icon was saved.",
  },
  {
    deleted: "The sign-in image was deleted.",
    kind: "sign_in_image",
    saved: "The sign-in image was saved.",
  },
] as const;

describe.each(brandingImages)(
  "updateTenantBrandingImageAction for $kind",
  ({ deleted, kind, saved }) => {
    beforeEach(() => {
      vi.clearAllMocks();
      vi.resetModules();
      mockGetAccessToken.mockResolvedValue("session-token");
    });

    it("uploads the chosen image and revalidates the cache of the public site and the settings screen", async () => {
      mockUploadTenantBrandingImage.mockResolvedValueOnce({
        image: storedImage("/images/tenants/stored-1"),
        ok: true,
      });

      const { updateTenantBrandingImageAction } = await import("./actions");

      const result = await updateTenantBrandingImageAction(
        null,
        brandingImageFormData({ intent: "upload", kind }, pngFile())
      );

      expect(result).toEqual({ message: saved, ok: true });
      expect(mockUploadTenantBrandingImage).toHaveBeenCalledWith(
        {
          kind,
          imageContentType: "image/png",
          imageData: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
          tenantId: TENANT_ID,
        },
        "en"
      );
      expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${TENANT_ID}:site`);
      expect(mockUpdateTag).toHaveBeenCalledWith(
        `tenant:${TENANT_ID}:theme-settings`
      );
    });

    it("calls the delete API without sending an image on removal", async () => {
      mockDeleteTenantBrandingImage.mockResolvedValueOnce({
        image: null,
        ok: true,
      });

      const { updateTenantBrandingImageAction } = await import("./actions");

      const result = await updateTenantBrandingImageAction(
        null,
        brandingImageFormData({ intent: "delete", kind })
      );

      expect(result).toEqual({ message: deleted, ok: true });
      expect(mockDeleteTenantBrandingImage).toHaveBeenCalledWith(
        TENANT_ID,
        kind,
        "en"
      );
      expect(mockUploadTenantBrandingImage).not.toHaveBeenCalled();
      expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${TENANT_ID}:site`);
      expect(mockUpdateTag).toHaveBeenCalledWith(
        `tenant:${TENANT_ID}:theme-settings`
      );
    });

    it("does not call the API when uploading without choosing an image", async () => {
      const { updateTenantBrandingImageAction } = await import("./actions");

      const result = await updateTenantBrandingImageAction(
        null,
        brandingImageFormData({ intent: "upload", kind })
      );

      expect(result).toEqual({ message: "Select an image file.", ok: false });
      expect(mockUploadTenantBrandingImage).not.toHaveBeenCalled();
      expect(mockUpdateTag).not.toHaveBeenCalled();
    });

    it("rejects a file over the size limit without reading it", async () => {
      const file = oversizedPngFile();
      const arrayBuffer = vi.spyOn(file, "arrayBuffer");

      const { updateTenantBrandingImageAction } = await import("./actions");

      const result = await updateTenantBrandingImageAction(
        null,
        brandingImageFormData({ intent: "upload", kind }, file)
      );

      expect(result).toEqual({
        message: "The image must be 10MB or smaller.",
        ok: false,
      });
      expect(arrayBuffer).not.toHaveBeenCalled();
      expect(mockUploadTenantBrandingImage).not.toHaveBeenCalled();
    });

    it("does not read the image for a request without a session", async () => {
      await endSessionOnce(mockGetAccessToken);

      const file = pngFile();
      const arrayBuffer = vi.spyOn(file, "arrayBuffer");

      const { updateTenantBrandingImageAction } = await import("./actions");

      await expectSignInRedirect(
        updateTenantBrandingImageAction(
          null,
          brandingImageFormData({ intent: "upload", kind }, file)
        )
      );

      expect(arrayBuffer).not.toHaveBeenCalled();
      expect(mockUploadTenantBrandingImage).not.toHaveBeenCalled();
    });

    it("rejects a file whose MIME type is not accepted", async () => {
      const file = new File([new Uint8Array([1])], "image.svg", {
        type: "image/svg+xml",
      });

      const { updateTenantBrandingImageAction } = await import("./actions");

      const result = await updateTenantBrandingImageAction(
        null,
        brandingImageFormData({ intent: "upload", kind }, file)
      );

      expect(result).toEqual({
        message: "Select a JPEG, PNG, or WebP image.",
        ok: false,
      });
      expect(mockUploadTenantBrandingImage).not.toHaveBeenCalled();
    });

    it("leaves the cache alone when the upload fails", async () => {
      mockUploadTenantBrandingImage.mockResolvedValueOnce({
        message: "Could not upload the image.",
        ok: false,
      });

      const { updateTenantBrandingImageAction } = await import("./actions");

      const result = await updateTenantBrandingImageAction(
        null,
        brandingImageFormData({ intent: "upload", kind }, pngFile())
      );

      expect(result).toEqual({
        message: "Could not upload the image.",
        ok: false,
      });
      expect(mockUpdateTag).not.toHaveBeenCalled();
    });
  }
);

describe("updateTenantBrandingImageAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it.each(["upload", "delete"])(
    "refuses to %s a kind the theme does not have",
    async (intent) => {
      const { updateTenantBrandingImageAction } = await import("./actions");

      const result = await updateTenantBrandingImageAction(
        null,
        brandingImageFormData({ intent, kind: "x_share" }, pngFile())
      );

      expect(result).toEqual({
        message: "Please check the information you entered.",
        ok: false,
      });
      expect(mockUploadTenantBrandingImage).not.toHaveBeenCalled();
      expect(mockDeleteTenantBrandingImage).not.toHaveBeenCalled();
      expect(mockUpdateTag).not.toHaveBeenCalled();
    }
  );
});

const brandMarkFormData = (
  values: Record<string, string>,
  file?: File
): FormData => {
  const formData = new FormData();

  for (const [name, value] of Object.entries(values)) {
    formData.set(name, value);
  }

  if (file) {
    formData.set("image", file);
  }

  return formData;
};

describe("updateTenantBrandMarkAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("uploads the chosen image with the guidelines shown and revalidates the public site and the screen", async () => {
    mockUploadTenantBrandMark.mockResolvedValueOnce({ mark: null, ok: true });

    const { updateTenantBrandMarkAction } = await import("./actions");

    const result = await updateTenantBrandMarkAction(
      null,
      brandMarkFormData(
        {
          intent: "upload",
          kind: "line_share",
          tenant_id: TENANT_ID,
          terms_accepted: "true",
        },
        pngFile()
      )
    );

    expect(result).toEqual({ message: "The mark was uploaded.", ok: true });
    expect(mockUploadTenantBrandMark).toHaveBeenCalledWith(
      {
        imageContentType: "image/png",
        imageData: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
        kind: "line_share",
        tenantId: TENANT_ID,
        termsUrl: BRAND_MARK_GUIDELINE_URLS.line_share,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${TENANT_ID}:site`);
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:brand-marks`
    );
  });

  it("does not read or send the image until the guidelines are accepted", async () => {
    const file = pngFile();
    const arrayBuffer = vi.spyOn(file, "arrayBuffer");

    const { updateTenantBrandMarkAction } = await import("./actions");

    const result = await updateTenantBrandMarkAction(
      null,
      brandMarkFormData(
        {
          intent: "upload",
          kind: "x_share",
          tenant_id: TENANT_ID,
        },
        file
      )
    );

    expect(result).toEqual({
      fieldErrors: {
        terms_accepted:
          "Accept the owner's guidelines before you upload the mark.",
      },
      message: "Accept the owner's guidelines before you upload the mark.",
      ok: false,
    });
    expect(arrayBuffer).not.toHaveBeenCalled();
    expect(mockUploadTenantBrandMark).not.toHaveBeenCalled();
  });

  it("does not read the image for a request without a session", async () => {
    await endSessionOnce(mockGetAccessToken);

    const file = pngFile();
    const arrayBuffer = vi.spyOn(file, "arrayBuffer");

    const { updateTenantBrandMarkAction } = await import("./actions");

    await expectSignInRedirect(
      updateTenantBrandMarkAction(
        null,
        brandMarkFormData(
          {
            intent: "upload",
            kind: "x_share",
            tenant_id: TENANT_ID,
            terms_accepted: "true",
          },
          file
        )
      )
    );

    expect(arrayBuffer).not.toHaveBeenCalled();
    expect(mockUploadTenantBrandMark).not.toHaveBeenCalled();
  });

  it("records the kind's guidelines whatever page the form names", async () => {
    mockUploadTenantBrandMark.mockResolvedValueOnce({ mark: null, ok: true });

    const { updateTenantBrandMarkAction } = await import("./actions");

    await updateTenantBrandMarkAction(
      null,
      brandMarkFormData(
        {
          intent: "upload",
          kind: "x_share",
          tenant_id: TENANT_ID,
          terms_accepted: "true",
          terms_url: "https://example.com/brand/guidelines",
        },
        pngFile()
      )
    );

    expect(mockUploadTenantBrandMark).toHaveBeenCalledWith(
      expect.objectContaining({ termsUrl: BRAND_MARK_GUIDELINE_URLS.x_share }),
      "en"
    );
  });

  it("refuses a kind the console does not offer", async () => {
    const { updateTenantBrandMarkAction } = await import("./actions");

    const result = await updateTenantBrandMarkAction(
      null,
      brandMarkFormData({
        intent: "delete",
        kind: "facebook_share",
        tenant_id: TENANT_ID,
      })
    );

    expect(result).toEqual({
      fieldErrors: { kind: "This mark cannot be uploaded." },
      message: "This mark cannot be uploaded.",
      ok: false,
    });
    expect(mockDeleteTenantBrandMark).not.toHaveBeenCalled();
  });

  it("deletes the mark without asking for the guidelines or an image", async () => {
    mockDeleteTenantBrandMark.mockResolvedValueOnce({ mark: null, ok: true });

    const { updateTenantBrandMarkAction } = await import("./actions");

    const result = await updateTenantBrandMarkAction(
      null,
      brandMarkFormData({
        intent: "delete",
        kind: "apple_sign_in",
        tenant_id: TENANT_ID,
      })
    );

    expect(result).toEqual({ message: "The mark was deleted.", ok: true });
    expect(mockDeleteTenantBrandMark).toHaveBeenCalledWith(
      TENANT_ID,
      "apple_sign_in",
      "en"
    );
    expect(mockUploadTenantBrandMark).not.toHaveBeenCalled();
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:brand-marks`
    );
  });

  it("leaves the cache alone when the upload fails", async () => {
    mockUploadTenantBrandMark.mockResolvedValueOnce({
      message: "Could not upload the mark. Please try again later.",
      ok: false,
    });

    const { updateTenantBrandMarkAction } = await import("./actions");

    const result = await updateTenantBrandMarkAction(
      null,
      brandMarkFormData(
        {
          intent: "upload",
          kind: "google_play_badge",
          tenant_id: TENANT_ID,
          terms_accepted: "true",
        },
        pngFile()
      )
    );

    expect(result).toEqual({
      message: "Could not upload the mark. Please try again later.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

const expectNothingSent = () => {
  for (const write of [
    mockUpdateTenantThemeSettings,
    mockUpdateTenantDarkThemeSettings,
    mockDeleteTenantDarkThemeSettings,
    mockUploadTenantBrandingImage,
    mockDeleteTenantBrandingImage,
    mockUploadTenantBrandMark,
    mockDeleteTenantBrandMark,
  ]) {
    expect(write).not.toHaveBeenCalled();
  }

  expect(mockUpdateTag).not.toHaveBeenCalled();
};

describe("a write the request may not make", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  const writes = [
    [
      "updateTenantThemeSettingsAction",
      async (actions: typeof import("./actions")) =>
        await actions.updateTenantThemeSettingsAction(null, themeFormData()),
    ],
    [
      "updateTenantDarkThemeAction",
      async (actions: typeof import("./actions")) =>
        await actions.updateTenantDarkThemeAction(
          null,
          themeFormData(DARK_COLORS)
        ),
    ],
    [
      "deleteTenantDarkThemeAction",
      async (actions: typeof import("./actions")) =>
        await actions.deleteTenantDarkThemeAction(
          null,
          textFormData({ tenant_id: TENANT_ID })
        ),
    ],
    [
      "updateTenantBrandingImageAction",
      async (actions: typeof import("./actions")) =>
        await actions.updateTenantBrandingImageAction(
          null,
          brandingImageFormData({ intent: "upload", kind: "icon" }, pngFile())
        ),
    ],
    [
      "updateTenantBrandMarkAction",
      async (actions: typeof import("./actions")) =>
        await actions.updateTenantBrandMarkAction(
          null,
          brandMarkFormData(
            {
              intent: "upload",
              kind: "line_share",
              tenant_id: TENANT_ID,
              terms_accepted: "true",
            },
            pngFile()
          )
        ),
    ],
  ] as const;

  it.each(writes)(
    "%s is refused for a request from another origin",
    async (_name, run) => {
      mockAssertSameOrigin.mockRejectedValueOnce(
        new Error("cross-origin request")
      );

      await expect(run(await import("./actions"))).rejects.toThrow(
        "cross-origin request"
      );

      expectNothingSent();
    }
  );

  it.each(writes)(
    "%s goes to sign-in for a request without a session",
    async (_name, run) => {
      await endSessionOnce(mockGetAccessToken);

      await expectSignInRedirect(run(await import("./actions")));

      expectNothingSent();
    }
  );
});
