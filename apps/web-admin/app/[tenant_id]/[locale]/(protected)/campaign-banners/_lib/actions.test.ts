import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  endSessionOnce,
  expectSignInRedirect,
} from "#lib/auth-session.testing";
import type { CampaignBannerItem } from "#lib/campaign-banner";

const TENANT_ID = "0194f3c0-0000-7000-8000-000000000001";

const {
  mockAssertSameOrigin,
  mockCreateCampaignBanner,
  mockDeleteCampaignBanner,
  mockGetAccessToken,
  mockReadCampaignBannerForWrite,
  mockRedirect,
  mockReorderCampaignBanners,
  mockUpdateCampaignBanner,
  mockUpdateTag,
  mockUploadCampaignBannerAspectImage,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockCreateCampaignBanner: vi.fn(),
  mockDeleteCampaignBanner: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockReadCampaignBannerForWrite: vi.fn(),
  // `redirect()` ends the Action by throwing, which the tests stand in for.
  mockRedirect: vi.fn((url: string) => {
    throw new Error(`redirect:${url}`);
  }),
  mockReorderCampaignBanners: vi.fn(),
  mockUpdateCampaignBanner: vi.fn(),
  mockUpdateTag: vi.fn(),
  mockUploadCampaignBannerAspectImage: vi.fn(),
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

vi.mock("next/navigation", () => ({
  redirect: mockRedirect,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("#lib/tenant-timezone", () => ({
  readTenantTimeZone: () => Promise.resolve("Asia/Tokyo"),
}));

vi.mock("#lib/campaign-banner", () => ({
  campaignBannersCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:console-campaign-banners`,
  createCampaignBanner: mockCreateCampaignBanner,
  deleteCampaignBanner: mockDeleteCampaignBanner,
  readCampaignBannerForWrite: mockReadCampaignBannerForWrite,
  reorderCampaignBanners: mockReorderCampaignBanners,
  updateCampaignBanner: mockUpdateCampaignBanner,
  uploadCampaignBannerAspectImage: mockUploadCampaignBannerAspectImage,
}));

const BANNER_ID = "018f0e6a-6000-7000-8000-000000000001";

const variant = {
  contentType: "image/webp",
  fileSizeBytes: 2048n,
  height: 900,
  label: "landscape_1600w",
  url: "https://cdn.example.com/campaign-banners/BANNER001/landscape.webp",
  variantType: "landscape",
  width: 1600,
};

const savedBanner = (overrides: Partial<CampaignBannerItem> = {}) => ({
  altText: "Summer sale, up to 50% off",
  endsAt: "2099-07-01T00:00:00Z",
  id: BANNER_ID,
  imageUpdatedAt: "2099-05-02T00:00:00Z",
  imageVariants: [variant],
  linkUrl: "/series/SERIES001",
  publicId: "BANNER001",
  published: true,
  startsAt: "2099-06-01T00:00:00Z",
  ...overrides,
});

const imageFile = () =>
  new File([new Uint8Array([1, 2, 3])], "banner.png", { type: "image/png" });

/** A form's fields to set over its defaults; `null` leaves one out. */
type FormFields = Record<string, string | File | null>;

const toFormData = (defaults: FormFields, fields: FormFields): FormData => {
  const formData = new FormData();

  for (const [name, value] of Object.entries({ ...defaults, ...fields })) {
    if (value !== null) {
      formData.set(name, value);
    }
  }

  return formData;
};

/** What the create form posts, with every field filled in. */
const createFormData = (fields: FormFields = {}) =>
  toFormData(
    {
      alt_text: "  Summer sale, up to 50% off  ",
      ends_at: "2099-07-01T00:00:00Z",
      eye_catch_image: imageFile(),
      link_url: "/series/SERIES001",
      published: "on",
      starts_at: "2099-06-01T00:00:00Z",
      tenant_id: TENANT_ID,
    },
    fields
  );

/** What the details form posts: the create fields and the ID, no image. */
const updateFormData = (fields: FormFields = {}) =>
  createFormData({
    campaign_banner_id: BANNER_ID,
    eye_catch_image: null,
    ...fields,
  });

/** What the cover image form posts: the banner it replaces and the image. */
const imageFormData = (fields: FormFields = {}) =>
  toFormData(
    {
      campaign_banner_id: BANNER_ID,
      current_eye_catch_image_updated_at: "2099-05-01T00:00:00Z",
      eye_catch_image: imageFile(),
      tenant_id: TENANT_ID,
    },
    fields
  );

/** The banner as the API holds it when its image is saved. */
const storedBanner = (overrides: Partial<CampaignBannerItem> = {}) => ({
  banner: savedBanner({
    imageUpdatedAt: "2099-05-01T00:00:00Z",
    ...overrides,
  }),
  ok: true,
});

// Evaluating the Actions' module graph for the first time takes far longer than
// any test's own work, so it is paid here rather than inside one test's timeout.
beforeAll(async () => {
  await import("./actions");
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
  // `withAdminSessionReauth` resolves the session before the mutation runs;
  // without a token every Action under test would redirect to /login.
  mockGetAccessToken.mockResolvedValue("session-token");
});

describe("createCampaignBannerAction", () => {
  it("creates the banner and opens it", async () => {
    mockCreateCampaignBanner.mockResolvedValueOnce({
      banner: savedBanner(),
      ok: true,
    });

    const { createCampaignBannerAction } = await import("./actions");

    await expect(
      createCampaignBannerAction(null, createFormData())
    ).rejects.toThrow("redirect:/campaign-banners/BANNER001?created=1");
    expect(mockCreateCampaignBanner).toHaveBeenCalledWith(
      {
        // Trimmed, as the API stores it.
        altText: "Summer sale, up to 50% off",
        endsAt: "2099-07-01T00:00:00Z",
        imageContentType: "image/png",
        imageData: new Uint8Array([1, 2, 3]),
        linkUrl: "/series/SERIES001",
        published: true,
        startsAt: "2099-06-01T00:00:00Z",
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-campaign-banners`
    );
  });

  it("reads the window's wall clocks in the tenant time zone", async () => {
    mockCreateCampaignBanner.mockResolvedValueOnce({
      banner: savedBanner(),
      ok: true,
    });

    const { createCampaignBannerAction } = await import("./actions");

    // Zone-less wall clocks, as posted by <input type="datetime-local">.
    await expect(
      createCampaignBannerAction(
        null,
        createFormData({
          ends_at: "2099-07-01T00:00",
          starts_at: "2099-06-01T00:00",
        })
      )
    ).rejects.toThrow("redirect:");
    // JST (UTC+9) — midnight in Tokyo is 15:00Z the day before.
    expect(mockCreateCampaignBanner).toHaveBeenCalledWith(
      expect.objectContaining({
        endsAt: "2099-06-30T15:00:00Z",
        startsAt: "2099-05-31T15:00:00Z",
      }),
      "en"
    );
  });

  it("refuses a banner with no image before it reaches the API", async () => {
    const { createCampaignBannerAction } = await import("./actions");

    const result = await createCampaignBannerAction(
      null,
      createFormData({ eye_catch_image: null })
    );

    expect(result).toEqual({
      fieldErrors: { eye_catch_image: "Select the banner image." },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockCreateCampaignBanner).not.toHaveBeenCalled();
  });

  it("refuses a banner with no link before it reaches the API", async () => {
    const { createCampaignBannerAction } = await import("./actions");

    const result = await createCampaignBannerAction(
      null,
      createFormData({ link_url: "  " })
    );

    expect(result).toEqual({
      fieldErrors: { link_url: "Enter where the banner links." },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockCreateCampaignBanner).not.toHaveBeenCalled();
  });

  it("refuses an alternative text longer than the API stores", async () => {
    const { createCampaignBannerAction } = await import("./actions");

    const result = await createCampaignBannerAction(
      null,
      createFormData({ alt_text: "a".repeat(256) })
    );

    expect(result).toEqual({
      fieldErrors: {
        alt_text: "Keep the alternative text to 255 characters or fewer.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockCreateCampaignBanner).not.toHaveBeenCalled();
  });

  it("refuses a link a browser would read as another site", async () => {
    const { createCampaignBannerAction } = await import("./actions");

    const result = await createCampaignBannerAction(
      null,
      createFormData({ link_url: "//example.com/campaign" })
    );

    expect(result).toMatchObject({ ok: false });
    expect(mockCreateCampaignBanner).not.toHaveBeenCalled();
  });

  it("refuses a window that is already over", async () => {
    const { createCampaignBannerAction } = await import("./actions");

    const result = await createCampaignBannerAction(
      null,
      createFormData({
        ends_at: "2000-01-02T00:00:00Z",
        starts_at: "2000-01-01T00:00:00Z",
      })
    );

    expect(result).toEqual({
      fieldErrors: {
        ends_at: "The end has to come after the start and still be ahead.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockCreateCampaignBanner).not.toHaveBeenCalled();
  });

  it("opens the cover image tab when the stored image cannot be confirmed", async () => {
    mockCreateCampaignBanner.mockResolvedValueOnce({
      banner: savedBanner({ imageUpdatedAt: "", imageVariants: [] }),
      ok: true,
    });

    const { createCampaignBannerAction } = await import("./actions");

    await expect(
      createCampaignBannerAction(null, createFormData())
    ).rejects.toThrow("redirect:/campaign-banners/BANNER001?tab=eye-catch");
  });

  it("reports the API's refusal next to the form", async () => {
    mockCreateCampaignBanner.mockResolvedValueOnce({
      message: "Could not save the campaign banner.",
      ok: false,
    });

    const { createCampaignBannerAction } = await import("./actions");
    const result = await createCampaignBannerAction(null, createFormData());

    expect(result).toEqual({
      message: "Could not save the campaign banner.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("updateCampaignBannerAction", () => {
  it("replaces the link, the alternative text, the window, and the published flag, keeping the image", async () => {
    mockUpdateCampaignBanner.mockResolvedValueOnce({
      banner: savedBanner({ published: false }),
      ok: true,
    });

    const { updateCampaignBannerAction } = await import("./actions");

    const result = await updateCampaignBannerAction(
      null,
      updateFormData({
        alt_text: "Autumn sale",
        link_url: "https://example.com/sale",
        published: null,
      })
    );

    expect(result).toEqual({
      message: "Campaign banner updated.",
      ok: true,
    });
    expect(mockUpdateCampaignBanner).toHaveBeenCalledWith(
      {
        altText: "Autumn sale",
        endsAt: "2099-07-01T00:00:00Z",
        id: BANNER_ID,
        linkUrl: "https://example.com/sale",
        published: false,
        startsAt: "2099-06-01T00:00:00Z",
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-campaign-banners`
    );
  });

  it("reads the window's wall clocks in the tenant time zone", async () => {
    mockUpdateCampaignBanner.mockResolvedValueOnce({
      banner: savedBanner(),
      ok: true,
    });

    const { updateCampaignBannerAction } = await import("./actions");

    await updateCampaignBannerAction(
      null,
      updateFormData({
        ends_at: "2099-07-01T00:00",
        starts_at: "2099-06-01T00:00",
      })
    );

    // JST (UTC+9) — midnight in Tokyo is 15:00Z the day before.
    expect(mockUpdateCampaignBanner).toHaveBeenCalledWith(
      expect.objectContaining({
        endsAt: "2099-06-30T15:00:00Z",
        startsAt: "2099-05-31T15:00:00Z",
      }),
      "en"
    );
  });

  it("leaves a window already over to the API, so an expired banner can be unpublished", async () => {
    mockUpdateCampaignBanner.mockResolvedValueOnce({
      banner: savedBanner(),
      ok: true,
    });

    const { updateCampaignBannerAction } = await import("./actions");

    const result = await updateCampaignBannerAction(
      null,
      updateFormData({
        ends_at: "2000-01-02T00:00:00Z",
        published: null,
        starts_at: "2000-01-01T00:00:00Z",
      })
    );

    expect(result).toMatchObject({ ok: true });
  });
});

describe("updateCampaignBannerImageAction", () => {
  it("replaces the whole image and confirms the new one was stored", async () => {
    mockReadCampaignBannerForWrite.mockResolvedValueOnce(storedBanner());
    mockUpdateCampaignBanner.mockResolvedValueOnce({
      banner: savedBanner(),
      ok: true,
    });

    const { updateCampaignBannerImageAction } = await import("./actions");

    const result = await updateCampaignBannerImageAction(null, imageFormData());

    expect(result).toEqual({ message: "Banner image updated.", ok: true });
    expect(mockReadCampaignBannerForWrite).toHaveBeenCalledWith(
      { id: BANNER_ID, tenantId: TENANT_ID },
      "en"
    );
    expect(mockUpdateCampaignBanner).toHaveBeenCalledWith(
      expect.objectContaining({
        imageContentType: "image/png",
        imageData: new Uint8Array([1, 2, 3]),
      }),
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-campaign-banners`
    );
  });

  // Someone unpublished the banner, moved its link, rewrote its words, and
  // rescheduled it after the cover image tab was rendered; that tab still
  // shows, and a form that posted them would send, the values from before.
  it("keeps the details saved since the form was rendered, whatever the form posts", async () => {
    mockReadCampaignBannerForWrite.mockResolvedValueOnce(
      storedBanner({
        altText: "Autumn sale",
        endsAt: "2099-09-01T00:00:00Z",
        linkUrl: "https://example.com/autumn",
        published: false,
        startsAt: "2099-08-01T00:00:00Z",
      })
    );
    mockUpdateCampaignBanner.mockResolvedValueOnce({
      banner: savedBanner({ published: false }),
      ok: true,
    });

    const { updateCampaignBannerImageAction } = await import("./actions");

    const result = await updateCampaignBannerImageAction(
      null,
      imageFormData({
        alt_text: "Summer sale, up to 50% off",
        ends_at: "2099-07-01T00:00:00Z",
        link_url: "/series/SERIES001",
        published: "on",
        starts_at: "2099-06-01T00:00:00Z",
      })
    );

    expect(result).toEqual({ message: "Banner image updated.", ok: true });
    expect(mockUpdateCampaignBanner).toHaveBeenCalledWith(
      {
        altText: "Autumn sale",
        endsAt: "2099-09-01T00:00:00Z",
        id: BANNER_ID,
        imageContentType: "image/png",
        imageData: new Uint8Array([1, 2, 3]),
        linkUrl: "https://example.com/autumn",
        published: false,
        startsAt: "2099-08-01T00:00:00Z",
        tenantId: TENANT_ID,
      },
      "en"
    );
  });

  it("asks for an image rather than saving nothing", async () => {
    const { updateCampaignBannerImageAction } = await import("./actions");

    const result = await updateCampaignBannerImageAction(
      null,
      imageFormData({ eye_catch_image: null })
    );

    expect(result).toEqual({
      message: "Select the banner image.",
      ok: false,
    });
    expect(mockReadCampaignBannerForWrite).not.toHaveBeenCalled();
    expect(mockUpdateCampaignBanner).not.toHaveBeenCalled();
  });

  it("saves nothing when the banner cannot be read as it stands", async () => {
    mockReadCampaignBannerForWrite.mockResolvedValueOnce({
      message: "The requested item was not found.",
      ok: false,
    });

    const { updateCampaignBannerImageAction } = await import("./actions");

    const result = await updateCampaignBannerImageAction(null, imageFormData());

    expect(result).toEqual({
      message: "The requested item was not found.",
      ok: false,
    });
    expect(mockUpdateCampaignBanner).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("does not report a save whose answer carries no generated images", async () => {
    mockReadCampaignBannerForWrite.mockResolvedValueOnce(storedBanner());
    mockUpdateCampaignBanner.mockResolvedValueOnce({
      banner: savedBanner({ imageVariants: [] }),
      ok: true,
    });

    const { updateCampaignBannerImageAction } = await import("./actions");

    const result = await updateCampaignBannerImageAction(null, imageFormData());

    expect(result).toEqual({
      message:
        "The upload was accepted, but generated images could not be confirmed. Please try again.",
      ok: false,
    });
  });

  it("does not report a save that kept the image the banner already held", async () => {
    mockReadCampaignBannerForWrite.mockResolvedValueOnce(storedBanner());
    mockUpdateCampaignBanner.mockResolvedValueOnce({
      banner: savedBanner({ imageUpdatedAt: "2099-05-01T00:00:00Z" }),
      ok: true,
    });

    const { updateCampaignBannerImageAction } = await import("./actions");

    const result = await updateCampaignBannerImageAction(null, imageFormData());

    expect(result).toEqual({
      message:
        "The upload has not been applied. Select the image again and try again.",
      ok: false,
    });
  });
});

describe("deleteCampaignBannerAction", () => {
  it("removes the banner and clears the list", async () => {
    mockDeleteCampaignBanner.mockResolvedValueOnce({ ok: true });

    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("campaign_banner_id", BANNER_ID);

    const { deleteCampaignBannerAction } = await import("./actions");
    const result = await deleteCampaignBannerAction(null, formData);

    expect(result).toEqual({ message: "Campaign banner deleted.", ok: true });
    expect(mockDeleteCampaignBanner).toHaveBeenCalledWith(
      { id: BANNER_ID, tenantId: TENANT_ID },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-campaign-banners`
    );
  });
});

describe("reorderCampaignBannersAction", () => {
  const SECOND_ID = "018f0e6a-6000-7000-8000-000000000002";

  it("posts the new order beside the one the list was showing", async () => {
    mockReorderCampaignBanners.mockResolvedValueOnce({ ok: true });

    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("ids", JSON.stringify([SECOND_ID, BANNER_ID]));
    formData.set("expected_ids", JSON.stringify([BANNER_ID, SECOND_ID]));

    const { reorderCampaignBannersAction } = await import("./actions");
    const result = await reorderCampaignBannersAction(formData);

    expect(result).toEqual({ ok: true });
    expect(mockReorderCampaignBanners).toHaveBeenCalledWith(
      {
        expectedIds: [BANNER_ID, SECOND_ID],
        ids: [SECOND_ID, BANNER_ID],
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-campaign-banners`
    );
  });

  it("refuses an order that does not match the one it replaces", async () => {
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("ids", JSON.stringify([BANNER_ID]));
    formData.set("expected_ids", JSON.stringify([BANNER_ID, SECOND_ID]));

    const { reorderCampaignBannersAction } = await import("./actions");
    const result = await reorderCampaignBannersAction(formData);

    expect(result).toEqual({
      message: "Could not change the banner order. Please try again later.",
      ok: false,
    });
    expect(mockReorderCampaignBanners).not.toHaveBeenCalled();
  });
});

describe("uploadCampaignBannerAspectImageAction", () => {
  it("names the ratio's minimum when the API refuses the image", async () => {
    mockUploadCampaignBannerAspectImage.mockResolvedValueOnce({
      imageRejected: true,
      ok: false,
    });

    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("campaign_banner_id", BANNER_ID);
    formData.set("variant_type", "landscape");
    formData.set("aspect_image", imageFile());

    const { uploadCampaignBannerAspectImageAction } = await import("./actions");
    const result = await uploadCampaignBannerAspectImageAction(null, formData);

    expect(result).toEqual({
      message:
        "Check the image. For this ratio, choose a JPEG, PNG, or WebP image no larger than 10MB and at least 1600x900px, then try again.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

/** Only the reported size matters to the schema, so the bytes stay cheap. */
const oversizedImage = () => {
  const file = imageFile();
  Object.defineProperty(file, "size", { value: 10 * 1024 * 1024 + 1 });

  return file;
};

/** The image is one of the form's several inputs. */
const besideTheImage = (message: string) => ({
  fieldErrors: { eye_catch_image: message },
  message: "Please check the information you entered.",
  ok: false,
});

/** The image is all the form asks for. */
const inTheMessage = (message: string) => ({ message, ok: false });

describe("the banner image upload", () => {
  const uploads = [
    {
      name: "createCampaignBannerAction",
      api: mockCreateCampaignBanner,
      refused: besideTheImage,
      run: async (actions: typeof import("./actions"), file: File) =>
        await actions.createCampaignBannerAction(
          null,
          createFormData({ eye_catch_image: file })
        ),
    },
    {
      name: "updateCampaignBannerImageAction",
      api: mockUpdateCampaignBanner,
      arrange: () => {
        mockReadCampaignBannerForWrite.mockResolvedValueOnce(storedBanner());
      },
      refused: inTheMessage,
      run: async (actions: typeof import("./actions"), file: File) =>
        await actions.updateCampaignBannerImageAction(
          null,
          imageFormData({ eye_catch_image: file })
        ),
    },
    {
      name: "uploadCampaignBannerAspectImageAction",
      api: mockUploadCampaignBannerAspectImage,
      refused: inTheMessage,
      run: async (actions: typeof import("./actions"), file: File) =>
        await actions.uploadCampaignBannerAspectImageAction(
          null,
          toFormData(
            {
              campaign_banner_id: BANNER_ID,
              tenant_id: TENANT_ID,
              variant_type: "landscape",
            },
            { aspect_image: file }
          )
        ),
    },
  ];

  it.each(uploads)(
    "$name refuses an image over 10MB without reading it or calling the API",
    async ({ api, refused, run }) => {
      const file = oversizedImage();
      const arrayBuffer = vi.spyOn(file, "arrayBuffer");

      const result = await run(await import("./actions"), file);

      expect(result).toEqual(refused("The image must be 10MB or smaller."));
      expect(arrayBuffer).not.toHaveBeenCalled();
      expect(api).not.toHaveBeenCalled();
    }
  );

  it.each(uploads)(
    "$name refuses a format other than JPEG, PNG, or WebP without calling the API",
    async ({ api, refused, run }) => {
      const file = new File(["<svg></svg>"], "image.svg", {
        type: "image/svg+xml",
      });

      const result = await run(await import("./actions"), file);

      expect(result).toEqual(refused("Select a JPEG, PNG, or WebP image."));
      expect(api).not.toHaveBeenCalled();
    }
  );

  it.each(uploads)(
    "$name reads the image only once the session is confirmed",
    async (upload) => {
      upload.arrange?.();

      upload.api.mockResolvedValueOnce({ message: "Refused.", ok: false });
      const file = imageFile();
      const arrayBuffer = vi.spyOn(file, "arrayBuffer");

      await upload.run(await import("./actions"), file);

      expect(arrayBuffer).toHaveBeenCalledOnce();
      expect(arrayBuffer.mock.invocationCallOrder[0]).toBeGreaterThan(
        mockGetAccessToken.mock.invocationCallOrder[0] ?? Infinity
      );
    }
  );
});

const rowFormData = () => {
  const formData = new FormData();
  formData.set("tenant_id", TENANT_ID);
  formData.set("campaign_banner_id", BANNER_ID);

  return formData;
};

const expectNothingSent = () => {
  expect(mockCreateCampaignBanner).not.toHaveBeenCalled();
  expect(mockUpdateCampaignBanner).not.toHaveBeenCalled();
  expect(mockDeleteCampaignBanner).not.toHaveBeenCalled();
  expect(mockReadCampaignBannerForWrite).not.toHaveBeenCalled();
  expect(mockReorderCampaignBanners).not.toHaveBeenCalled();
  expect(mockUploadCampaignBannerAspectImage).not.toHaveBeenCalled();
  expect(mockUpdateTag).not.toHaveBeenCalled();
};

describe("a write the request may not make", () => {
  const writes = [
    [
      "createCampaignBannerAction",
      async (actions: typeof import("./actions")) =>
        await actions.createCampaignBannerAction(null, createFormData()),
    ],
    [
      "updateCampaignBannerAction",
      async (actions: typeof import("./actions")) =>
        await actions.updateCampaignBannerAction(null, updateFormData()),
    ],
    [
      "updateCampaignBannerImageAction",
      async (actions: typeof import("./actions")) =>
        await actions.updateCampaignBannerImageAction(null, imageFormData()),
    ],
    [
      "deleteCampaignBannerAction",
      async (actions: typeof import("./actions")) =>
        await actions.deleteCampaignBannerAction(null, rowFormData()),
    ],
    [
      "reorderCampaignBannersAction",
      async (actions: typeof import("./actions")) => {
        const formData = new FormData();

        formData.set("tenant_id", TENANT_ID);
        formData.set("ids", JSON.stringify([BANNER_ID]));
        formData.set("expected_ids", JSON.stringify([BANNER_ID]));

        return await actions.reorderCampaignBannersAction(formData);
      },
    ],
    [
      "uploadCampaignBannerAspectImageAction",
      async (actions: typeof import("./actions")) => {
        const formData = rowFormData();

        formData.set("variant_type", "landscape");
        formData.set("aspect_image", imageFile());

        return await actions.uploadCampaignBannerAspectImageAction(
          null,
          formData
        );
      },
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
      expect(mockRedirect).not.toHaveBeenCalled();
    }
  );

  it.each(writes)(
    "%s goes to sign-in for a request without a session",
    async (_name, run) => {
      await endSessionOnce(mockGetAccessToken, mockRedirect);

      await expectSignInRedirect(run(await import("./actions")));

      expectNothingSent();
    }
  );
});
