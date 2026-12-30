import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  endSessionOnce,
  expectSignInRedirect,
} from "#lib/auth-session.testing";
import type { VolumeItem } from "#lib/volume";

const TENANT_ID = "0194f3c0-0000-7000-8000-000000000001";

const {
  mockAssertSameOrigin,
  mockCreateVolume,
  mockDeleteVolumeCoverImage,
  mockGetAccessToken,
  mockGetTenantCurrency,
  mockPublishVolume,
  mockRedirect,
  mockReorderVolumes,
  mockSetVolumeBookstoreLinks,
  mockSetVolumeEpisodes,
  mockUpdateTag,
  mockUpdateVolume,
  mockUploadVolumeCoverImage,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockCreateVolume: vi.fn(),
  mockDeleteVolumeCoverImage: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockGetTenantCurrency: vi.fn(),
  mockPublishVolume: vi.fn(),
  // `redirect()` ends the Action by throwing, which the tests stand in for.
  mockRedirect: vi.fn((url: string) => {
    throw new Error(`redirect:${url}`);
  }),
  mockReorderVolumes: vi.fn(),
  mockSetVolumeBookstoreLinks: vi.fn(),
  mockSetVolumeEpisodes: vi.fn(),
  mockUpdateTag: vi.fn(),
  mockUpdateVolume: vi.fn(),
  mockUploadVolumeCoverImage: vi.fn(),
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

vi.mock("#lib/public-api", () => ({
  getTenantCurrency: mockGetTenantCurrency,
}));

vi.mock("#lib/promotion-code", () => ({
  promotionCodesCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:promotion-codes`,
}));

vi.mock("#lib/purchase", () => ({
  purchasesCacheTag: (tenantId: string) => `tenant:${tenantId}:purchases`,
}));

vi.mock("#lib/volume", () => ({
  createVolume: mockCreateVolume,
  deleteVolumeCoverImage: mockDeleteVolumeCoverImage,
  publishVolume: mockPublishVolume,
  reorderVolumes: mockReorderVolumes,
  setVolumeBookstoreLinks: mockSetVolumeBookstoreLinks,
  setVolumeEpisodes: mockSetVolumeEpisodes,
  updateVolume: mockUpdateVolume,
  uploadVolumeCoverImage: mockUploadVolumeCoverImage,
  volumesCacheTag: (tenantId: string, seriesId: string) =>
    `tenant:${tenantId}:volumes:${seriesId}`,
}));

const SERIES_ID = "018f0e6a-6000-7000-8000-0000000000a1";
const VOLUME_ID = "018f0e6a-6000-7000-8000-0000000000b1";
const OTHER_VOLUME_ID = "018f0e6a-6000-7000-8000-0000000000b2";
const EPISODE_ONE = "018f0e6a-6000-7000-8000-0000000000c1";
const EPISODE_TWO = "018f0e6a-6000-7000-8000-0000000000c2";

const savedVolume = (overrides: Partial<VolumeItem> = {}) => ({
  bookstoreLinks: [],
  coverImageUpdatedAt: "",
  coverImageVariants: [],
  episodeIds: [],
  id: VOLUME_ID,
  price: 1200,
  publicId: "VOLUME001",
  published: false,
  publishedAt: "",
  title: "Volume 1",
  ...overrides,
});

const portraitVariant = {
  contentType: "image/webp",
  fileSizeBytes: 2048n,
  height: 1600,
  label: "portrait_1200w",
  url: "https://cdn.example.com/volume-covers/COVER001/portrait.webp",
  variantType: "portrait",
  width: 1200,
};

/** A form posting `fields` beside the tenant and the series every form names. */
const formData = (fields: Record<string, string | File>) => {
  const data = new FormData();
  data.set("tenant_id", TENANT_ID);
  data.set("series_id", SERIES_ID);

  for (const [name, value] of Object.entries(fields)) {
    data.set(name, value);
  }

  return data;
};

/** What the create form posts, with every field filled in. */
const createForm = (fields: Record<string, string> = {}) =>
  formData({
    price: "1200",
    price_currency: "JPY",
    series_public_id: "SeedSERSAAA1",
    title: "Volume 1",
    ...fields,
  });

/** What the volume's own screen posts for its title and price. */
const updateForm = (fields: Record<string, string> = {}) =>
  formData({
    price: "1500",
    price_currency: "JPY",
    title: "Volume one",
    volume_id: VOLUME_ID,
    ...fields,
  });

/** What the bookstore links form posts for `links`. */
const linksForm = (links: { label: string; url: string }[]) =>
  formData({
    bookstore_links: JSON.stringify(links),
    volume_id: VOLUME_ID,
  });

const coverFile = () =>
  new File([new Uint8Array([1, 2, 3])], "cover.png", { type: "image/png" });

// Evaluating the Actions' module graph for the first time takes far longer than
// any test's own work, so it is paid here rather than inside one test's timeout.
beforeAll(async () => {
  await import("./actions");
});

beforeEach(() => {
  vi.resetModules();
  // `withAdminSessionReauth` resolves the session before the mutation runs;
  // without a token every Action under test would redirect to /login.
  mockGetAccessToken.mockResolvedValue("session-token");
  mockGetTenantCurrency.mockResolvedValue("JPY");
});

describe("createVolumeAction", () => {
  it("creates the volume in the tenant's currency and opens it", async () => {
    mockCreateVolume.mockResolvedValueOnce({ ok: true, volume: savedVolume() });

    const { createVolumeAction } = await import("./actions");

    await expect(createVolumeAction(null, createForm())).rejects.toThrow(
      "redirect:/series/SeedSERSAAA1/volumes/VOLUME001?created=1"
    );
    expect(mockCreateVolume).toHaveBeenCalledWith(
      {
        currency: "JPY",
        price: 1200,
        seriesId: SERIES_ID,
        tenantId: TENANT_ID,
        title: "Volume 1",
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:volumes:${SERIES_ID}`
    );
  });

  it("reads a price in the minor unit of a currency with decimals", async () => {
    mockGetTenantCurrency.mockResolvedValue("USD");
    mockCreateVolume.mockResolvedValueOnce({ ok: true, volume: savedVolume() });

    const { createVolumeAction } = await import("./actions");

    await expect(
      createVolumeAction(
        null,
        createForm({ price: "9.99", price_currency: "USD" })
      )
    ).rejects.toThrow("redirect:");
    expect(mockCreateVolume).toHaveBeenCalledWith(
      expect.objectContaining({ currency: "USD", price: 999 }),
      "en"
    );
  });

  it("refuses a series public ID that would lead to another screen", async () => {
    const { createVolumeAction } = await import("./actions");

    await expect(
      createVolumeAction(null, createForm({ series_public_id: "../settings" }))
    ).resolves.toEqual({
      fieldErrors: { series_public_id: "The series ID is missing." },
      message: "The series ID is missing.",
      ok: false,
    });
    expect(mockCreateVolume).not.toHaveBeenCalled();
  });

  // A volume is never free, so the API would refuse it anyway.
  it("refuses a price of 0 before it reaches the API", async () => {
    const { createVolumeAction } = await import("./actions");

    await expect(
      createVolumeAction(null, createForm({ price: "0" }))
    ).resolves.toEqual({
      fieldErrors: {
        price:
          "Enter a price above 0, with no more decimal places than the tenant's currency has.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockCreateVolume).not.toHaveBeenCalled();
  });

  it("refuses a form opened before the tenant's currency changed", async () => {
    mockGetTenantCurrency.mockResolvedValue("USD");

    const { createVolumeAction } = await import("./actions");

    const result = await createVolumeAction(null, createForm());

    expect(result).toMatchObject({ ok: false });
    expect(mockCreateVolume).not.toHaveBeenCalled();
  });

  it("refuses a blank title", async () => {
    const { createVolumeAction } = await import("./actions");

    await expect(
      createVolumeAction(null, createForm({ title: "   " }))
    ).resolves.toMatchObject({
      fieldErrors: { title: "Enter the volume's title." },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockCreateVolume).not.toHaveBeenCalled();
  });

  it("reports the API's refusal and stays on the form", async () => {
    mockCreateVolume.mockResolvedValueOnce({
      message: "This series already holds as many volumes as it may.",
      ok: false,
    });

    const { createVolumeAction } = await import("./actions");

    await expect(createVolumeAction(null, createForm())).resolves.toEqual({
      message: "This series already holds as many volumes as it may.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("updateVolumeAction", () => {
  it("replaces the title and the price together", async () => {
    mockUpdateVolume.mockResolvedValueOnce({
      ok: true,
      volume: savedVolume({ price: 1500, title: "Volume one" }),
    });

    const { updateVolumeAction } = await import("./actions");

    await expect(updateVolumeAction(null, updateForm())).resolves.toEqual({
      message: "Volume updated.",
      ok: true,
    });
    expect(mockUpdateVolume).toHaveBeenCalledWith(
      {
        currency: "JPY",
        id: VOLUME_ID,
        price: 1500,
        tenantId: TENANT_ID,
        title: "Volume one",
      },
      "en"
    );
    // The purchase and promotion code lists show the volume's title as well.
    expect(mockUpdateTag.mock.calls).toEqual([
      [`tenant:${TENANT_ID}:volumes:${SERIES_ID}`],
      [`tenant:${TENANT_ID}:purchases`],
      [`tenant:${TENANT_ID}:promotion-codes`],
    ]);
  });

  it("refuses a price of 0 before it reaches the API", async () => {
    const { updateVolumeAction } = await import("./actions");

    await expect(
      updateVolumeAction(null, updateForm({ price: "0" }))
    ).resolves.toEqual({
      fieldErrors: {
        price:
          "Enter a price above 0, with no more decimal places than the tenant's currency has.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockUpdateVolume).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("refuses a form opened before the tenant's currency changed", async () => {
    mockGetTenantCurrency.mockResolvedValue("USD");

    const { updateVolumeAction } = await import("./actions");

    await expect(updateVolumeAction(null, updateForm())).resolves.toEqual({
      message:
        "The tenant's currency changed after this form was opened. Reload the page and enter the price again.",
      ok: false,
    });
    expect(mockUpdateVolume).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("reports the API's refusal and clears no tag", async () => {
    mockUpdateVolume.mockResolvedValueOnce({
      message: "The volume was refused.",
      ok: false,
    });

    const { updateVolumeAction } = await import("./actions");

    await expect(updateVolumeAction(null, updateForm())).resolves.toEqual({
      message: "The volume was refused.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("publishVolumeAction", () => {
  it("puts the volume on sale", async () => {
    mockPublishVolume.mockResolvedValueOnce({
      ok: true,
      volume: savedVolume({ published: true }),
    });

    const { publishVolumeAction } = await import("./actions");

    await expect(
      publishVolumeAction(
        null,
        formData({ published: "1", volume_id: VOLUME_ID })
      )
    ).resolves.toEqual({ message: "The volume is on sale.", ok: true });
    expect(mockPublishVolume).toHaveBeenCalledWith(
      { id: VOLUME_ID, published: true, tenantId: TENANT_ID },
      "en"
    );
  });

  it("takes the volume off sale", async () => {
    mockPublishVolume.mockResolvedValueOnce({
      ok: true,
      volume: savedVolume({ published: false }),
    });

    const { publishVolumeAction } = await import("./actions");

    await expect(
      publishVolumeAction(
        null,
        formData({ published: "0", volume_id: VOLUME_ID })
      )
    ).resolves.toEqual({ message: "The volume was taken off sale.", ok: true });
    expect(mockPublishVolume).toHaveBeenCalledWith(
      { id: VOLUME_ID, published: false, tenantId: TENANT_ID },
      "en"
    );
  });

  it.each([
    ["putting the volume on sale", "1"],
    ["taking the volume off sale", "0"],
  ])(
    "reports the API's refusal of %s and clears no tag",
    async (_, published) => {
      mockPublishVolume.mockResolvedValueOnce({
        message: "The sale was refused.",
        ok: false,
      });

      const { publishVolumeAction } = await import("./actions");

      await expect(
        publishVolumeAction(null, formData({ published, volume_id: VOLUME_ID }))
      ).resolves.toEqual({ message: "The sale was refused.", ok: false });
      expect(mockUpdateTag).not.toHaveBeenCalled();
    }
  );
});

describe("setVolumeEpisodesAction", () => {
  it("replaces the episodes with the list in the order posted", async () => {
    mockSetVolumeEpisodes.mockResolvedValueOnce({
      ok: true,
      volume: savedVolume({ episodeIds: [EPISODE_TWO, EPISODE_ONE] }),
    });

    const { setVolumeEpisodesAction } = await import("./actions");

    await expect(
      setVolumeEpisodesAction(
        null,
        formData({
          episode_ids: JSON.stringify([EPISODE_TWO, EPISODE_ONE]),
          volume_id: VOLUME_ID,
        })
      )
    ).resolves.toEqual({ message: "Episodes saved.", ok: true });
    expect(mockSetVolumeEpisodes).toHaveBeenCalledWith(
      {
        episodeIds: [EPISODE_TWO, EPISODE_ONE],
        id: VOLUME_ID,
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:volumes:${SERIES_ID}`
    );
  });

  it("refuses an episode named twice", async () => {
    const { setVolumeEpisodesAction } = await import("./actions");

    const result = await setVolumeEpisodesAction(
      null,
      formData({
        episode_ids: JSON.stringify([EPISODE_ONE, EPISODE_ONE]),
        volume_id: VOLUME_ID,
      })
    );

    expect(result).toMatchObject({ ok: false });
    expect(mockSetVolumeEpisodes).not.toHaveBeenCalled();
  });

  it("refuses an entry that is not an episode id", async () => {
    const { setVolumeEpisodesAction } = await import("./actions");

    const result = await setVolumeEpisodesAction(
      null,
      formData({
        episode_ids: JSON.stringify(["not-an-id"]),
        volume_id: VOLUME_ID,
      })
    );

    expect(result).toMatchObject({ ok: false });
    expect(mockSetVolumeEpisodes).not.toHaveBeenCalled();
  });

  it("reports the API's refusal and clears no tag", async () => {
    mockSetVolumeEpisodes.mockResolvedValueOnce({
      message: "The episodes were refused.",
      ok: false,
    });

    const { setVolumeEpisodesAction } = await import("./actions");

    await expect(
      setVolumeEpisodesAction(
        null,
        formData({
          episode_ids: JSON.stringify([EPISODE_ONE]),
          volume_id: VOLUME_ID,
        })
      )
    ).resolves.toEqual({ message: "The episodes were refused.", ok: false });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("setVolumeBookstoreLinksAction", () => {
  it("replaces the links with the list in the order posted", async () => {
    mockSetVolumeBookstoreLinks.mockResolvedValueOnce({
      ok: true,
      volume: savedVolume(),
    });

    const { setVolumeBookstoreLinksAction } = await import("./actions");

    await expect(
      setVolumeBookstoreLinksAction(
        null,
        linksForm([
          { label: " Bookstore B ", url: "https://shop.example.net/v1 " },
          { label: "Bookstore A", url: "https://books.example.com/volume-1" },
        ])
      )
    ).resolves.toEqual({ message: "Bookstore links saved.", ok: true });
    expect(mockSetVolumeBookstoreLinks).toHaveBeenCalledWith(
      {
        bookstoreLinks: [
          { label: "Bookstore B", url: "https://shop.example.net/v1" },
          { label: "Bookstore A", url: "https://books.example.com/volume-1" },
        ],
        id: VOLUME_ID,
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:volumes:${SERIES_ID}`
    );
  });

  it("sends an emptied list, which leaves the volume with none", async () => {
    mockSetVolumeBookstoreLinks.mockResolvedValueOnce({
      ok: true,
      volume: savedVolume(),
    });

    const { setVolumeBookstoreLinksAction } = await import("./actions");

    await setVolumeBookstoreLinksAction(null, linksForm([]));

    expect(mockSetVolumeBookstoreLinks).toHaveBeenCalledWith(
      { bookstoreLinks: [], id: VOLUME_ID, tenantId: TENANT_ID },
      "en"
    );
  });

  it("refuses an http URL on its row before it reaches the API", async () => {
    const { setVolumeBookstoreLinksAction } = await import("./actions");

    const message =
      "Enter a URL that starts with https:// and is at most 2,048 characters for link 2.";

    await expect(
      setVolumeBookstoreLinksAction(
        null,
        linksForm([
          { label: "Bookstore A", url: "https://books.example.com/volume-1" },
          { label: "Bookstore B", url: "http://shop.example.net/v1" },
        ])
      )
    ).resolves.toEqual({
      message: "Please check the information you entered.",
      fieldErrors: { "bookstore_links[1].url": message },
      ok: false,
    });
    expect(mockSetVolumeBookstoreLinks).not.toHaveBeenCalled();
  });

  it("refuses a label longer than 50 characters, naming the row", async () => {
    const { setVolumeBookstoreLinksAction } = await import("./actions");
    const message = "Enter a label of 1 to 50 characters for link 1.";

    await expect(
      setVolumeBookstoreLinksAction(
        null,
        linksForm([
          { label: "B".repeat(51), url: "https://books.example.com/volume-1" },
        ])
      )
    ).resolves.toEqual({
      message: "Please check the information you entered.",
      fieldErrors: { "bookstore_links[0].label": message },
      ok: false,
    });
    expect(mockSetVolumeBookstoreLinks).not.toHaveBeenCalled();
  });

  // The API counts characters by code point, so a character outside the BMP,
  // two UTF-16 units, is still one character: the label is 50 of them and the
  // URL 1526, which zod's own bounds would read as 51 and 3026.
  it("counts characters as the API does", async () => {
    mockSetVolumeBookstoreLinks.mockResolvedValueOnce({
      ok: true,
      volume: savedVolume(),
    });

    const { setVolumeBookstoreLinksAction } = await import("./actions");
    const label = `${"B".repeat(49)}\u{1F4DA}`;
    const url = `https://books.example.com/${"\u{1F4DA}".repeat(1500)}`;

    await expect(
      setVolumeBookstoreLinksAction(null, linksForm([{ label, url }]))
    ).resolves.toEqual({ message: "Bookstore links saved.", ok: true });
    expect(mockSetVolumeBookstoreLinks).toHaveBeenCalledWith(
      {
        bookstoreLinks: [{ label, url }],
        id: VOLUME_ID,
        tenantId: TENANT_ID,
      },
      "en"
    );
  });

  it("refuses an eleventh link", async () => {
    const { setVolumeBookstoreLinksAction } = await import("./actions");

    await expect(
      setVolumeBookstoreLinksAction(
        null,
        linksForm(
          Array.from({ length: 11 }, (_, index) => ({
            label: `Bookstore ${index + 1}`,
            url: `https://books.example.com/${index + 1}`,
          }))
        )
      )
    ).resolves.toEqual({
      message: "A volume can have up to 10 bookstore links.",
      ok: false,
    });
    expect(mockSetVolumeBookstoreLinks).not.toHaveBeenCalled();
  });

  it("refuses a list the editor did not write", async () => {
    const { setVolumeBookstoreLinksAction } = await import("./actions");

    await expect(
      setVolumeBookstoreLinksAction(
        null,
        formData({ bookstore_links: "{", volume_id: VOLUME_ID })
      )
    ).resolves.toMatchObject({ ok: false });
    expect(mockSetVolumeBookstoreLinks).not.toHaveBeenCalled();
  });

  it("hands on the rows the API refused", async () => {
    const fieldErrors = {
      "bookstore_links[0].url": "Enter a URL for link 1.",
    };

    mockSetVolumeBookstoreLinks.mockResolvedValueOnce({
      fieldErrors,
      message: "Enter a URL for link 1.",
      ok: false,
    });

    const { setVolumeBookstoreLinksAction } = await import("./actions");

    await expect(
      setVolumeBookstoreLinksAction(
        null,
        linksForm([{ label: "Bookstore A", url: "https://books.example.com" }])
      )
    ).resolves.toEqual({
      fieldErrors,
      message: "Enter a URL for link 1.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("reorderVolumesAction", () => {
  it("posts the new order beside the order the screen was showing", async () => {
    mockReorderVolumes.mockResolvedValueOnce({ ok: true });

    const { reorderVolumesAction } = await import("./actions");

    await expect(
      reorderVolumesAction(
        formData({
          expected_ids: JSON.stringify([VOLUME_ID, OTHER_VOLUME_ID]),
          ids: JSON.stringify([OTHER_VOLUME_ID, VOLUME_ID]),
        })
      )
    ).resolves.toEqual({ ok: true });
    expect(mockReorderVolumes).toHaveBeenCalledWith(
      {
        expectedIds: [VOLUME_ID, OTHER_VOLUME_ID],
        ids: [OTHER_VOLUME_ID, VOLUME_ID],
        seriesId: SERIES_ID,
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:volumes:${SERIES_ID}`
    );
  });

  it.each([
    [true, [`tenant:${TENANT_ID}:volumes:${SERIES_ID}`]],
    [false, []],
  ])(
    "clears the volumes' tag on a refusal only when the volumes changed (%s)",
    async (conflict, clearedTags) => {
      mockUpdateTag.mockClear();
      mockReorderVolumes.mockResolvedValueOnce({
        conflict,
        message: "The order was refused.",
        ok: false,
      });

      const { reorderVolumesAction } = await import("./actions");

      await expect(
        reorderVolumesAction(
          formData({
            expected_ids: JSON.stringify([VOLUME_ID, OTHER_VOLUME_ID]),
            ids: JSON.stringify([OTHER_VOLUME_ID, VOLUME_ID]),
          })
        )
      ).resolves.toEqual({ message: "The order was refused.", ok: false });
      expect(mockUpdateTag.mock.calls.flat()).toEqual(clearedTags);
    }
  );

  it("refuses an order that is not as long as the one it replaces", async () => {
    const { reorderVolumesAction } = await import("./actions");

    await expect(
      reorderVolumesAction(
        formData({
          expected_ids: JSON.stringify([VOLUME_ID, OTHER_VOLUME_ID]),
          ids: JSON.stringify([VOLUME_ID]),
        })
      )
    ).resolves.toEqual({
      message: "Could not change the volume order. Please try again later.",
      ok: false,
    });
    expect(mockReorderVolumes).not.toHaveBeenCalled();
  });
});

describe("updateVolumeCoverAction", () => {
  it("uploads the picked image as the volume's cover", async () => {
    mockUploadVolumeCoverImage.mockResolvedValueOnce({
      ok: true,
      volume: savedVolume({
        coverImageUpdatedAt: "2099-05-02T00:00:00Z",
        coverImageVariants: [portraitVariant],
      }),
    });

    const { updateVolumeCoverAction } = await import("./actions");

    await expect(
      updateVolumeCoverAction(
        null,
        formData({
          clear_eye_catch_image: "0",
          current_eye_catch_image_updated_at: "2099-05-01T00:00:00Z",
          eye_catch_image: coverFile(),
          volume_id: VOLUME_ID,
        })
      )
    ).resolves.toEqual({ message: "Cover image updated.", ok: true });
    expect(mockUploadVolumeCoverImage).toHaveBeenCalledWith(
      {
        id: VOLUME_ID,
        imageContentType: "image/png",
        imageData: new Uint8Array([1, 2, 3]),
        tenantId: TENANT_ID,
      },
      "en"
    );
  });

  it("reports an upload the API answered with the cover it already had", async () => {
    mockUploadVolumeCoverImage.mockResolvedValueOnce({
      ok: true,
      volume: savedVolume({
        coverImageUpdatedAt: "2099-05-01T00:00:00Z",
        coverImageVariants: [portraitVariant],
      }),
    });

    const { updateVolumeCoverAction } = await import("./actions");

    await expect(
      updateVolumeCoverAction(
        null,
        formData({
          clear_eye_catch_image: "0",
          current_eye_catch_image_updated_at: "2099-05-01T00:00:00Z",
          eye_catch_image: coverFile(),
          volume_id: VOLUME_ID,
        })
      )
    ).resolves.toEqual({
      message:
        "The upload has not been applied. Select the image again and try again.",
      ok: false,
    });
  });

  it("reports an upload that came back without generated images, and clears the volumes the save changed", async () => {
    mockUploadVolumeCoverImage.mockResolvedValueOnce({
      ok: true,
      volume: savedVolume({
        coverImageUpdatedAt: "2099-05-02T00:00:00Z",
        coverImageVariants: [],
      }),
    });

    const { updateVolumeCoverAction } = await import("./actions");

    await expect(
      updateVolumeCoverAction(
        null,
        formData({
          clear_eye_catch_image: "0",
          current_eye_catch_image_updated_at: "2099-05-01T00:00:00Z",
          eye_catch_image: coverFile(),
          volume_id: VOLUME_ID,
        })
      )
    ).resolves.toEqual({
      message:
        "The upload was accepted, but generated images could not be confirmed. Please try again.",
      ok: false,
    });
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:volumes:${SERIES_ID}`
    );
  });

  it("removes the cover when the delete toggle is set", async () => {
    mockDeleteVolumeCoverImage.mockResolvedValueOnce({
      ok: true,
      volume: savedVolume(),
    });

    const { updateVolumeCoverAction } = await import("./actions");

    await expect(
      updateVolumeCoverAction(
        null,
        formData({ clear_eye_catch_image: "1", volume_id: VOLUME_ID })
      )
    ).resolves.toEqual({ message: "Cover image deleted.", ok: true });
    expect(mockDeleteVolumeCoverImage).toHaveBeenCalledWith(
      { id: VOLUME_ID, tenantId: TENANT_ID },
      "en"
    );
    expect(mockUploadVolumeCoverImage).not.toHaveBeenCalled();
  });

  it("asks for a choice when nothing was picked", async () => {
    const { updateVolumeCoverAction } = await import("./actions");

    await expect(
      updateVolumeCoverAction(
        null,
        formData({ clear_eye_catch_image: "0", volume_id: VOLUME_ID })
      )
    ).resolves.toEqual({
      message: "Select an image, or choose to delete the current one.",
      ok: false,
    });
  });
});

/** Only the reported size matters to the schema, so the bytes stay cheap. */
const oversizedImage = () => {
  const file = coverFile();
  Object.defineProperty(file, "size", { value: 10 * 1024 * 1024 + 1 });

  return file;
};

describe("the volume cover upload", () => {
  const uploads = [
    {
      name: "updateVolumeCoverAction",
      api: mockUploadVolumeCoverImage,
      run: async (actions: typeof import("./actions"), file: File) =>
        await actions.updateVolumeCoverAction(
          null,
          formData({
            clear_eye_catch_image: "0",
            eye_catch_image: file,
            volume_id: VOLUME_ID,
          })
        ),
    },
  ];

  it.each(uploads)(
    "$name refuses an image over 10MB without reading it or calling the API",
    async ({ api, run }) => {
      const file = oversizedImage();
      const arrayBuffer = vi.spyOn(file, "arrayBuffer");

      const result = await run(await import("./actions"), file);

      expect(result).toMatchObject({
        message: "The image must be 10MB or smaller.",
        ok: false,
      });
      expect(arrayBuffer).not.toHaveBeenCalled();
      expect(api).not.toHaveBeenCalled();
    }
  );

  it.each(uploads)(
    "$name refuses a format publira server never reads without calling the API",
    async ({ api, run }) => {
      const file = new File(["<svg></svg>"], "image.svg", {
        type: "image/svg+xml",
      });

      const result = await run(await import("./actions"), file);

      expect(result).toMatchObject({
        message: "Select a JPEG, PNG, WebP, HEIC, AVIF, or JPEG XL image.",
        ok: false,
      });
      expect(api).not.toHaveBeenCalled();
    }
  );

  it.each(uploads)(
    "$name reads the image only once the session is confirmed",
    async (upload) => {
      upload.api.mockResolvedValueOnce({ message: "Refused.", ok: false });
      const file = coverFile();
      const arrayBuffer = vi.spyOn(file, "arrayBuffer");

      await upload.run(await import("./actions"), file);

      expect(arrayBuffer).toHaveBeenCalledOnce();
      expect(arrayBuffer.mock.invocationCallOrder[0]).toBeGreaterThan(
        mockGetAccessToken.mock.invocationCallOrder[0] ?? Infinity
      );
    }
  );
});

const expectNothingSent = () => {
  expect(mockCreateVolume).not.toHaveBeenCalled();
  expect(mockUpdateVolume).not.toHaveBeenCalled();
  expect(mockPublishVolume).not.toHaveBeenCalled();
  expect(mockSetVolumeEpisodes).not.toHaveBeenCalled();
  expect(mockSetVolumeBookstoreLinks).not.toHaveBeenCalled();
  expect(mockReorderVolumes).not.toHaveBeenCalled();
  expect(mockUploadVolumeCoverImage).not.toHaveBeenCalled();
  expect(mockDeleteVolumeCoverImage).not.toHaveBeenCalled();
  expect(mockUpdateTag).not.toHaveBeenCalled();
};

describe("a write the request may not make", () => {
  const writes = [
    [
      "createVolumeAction",
      async (actions: typeof import("./actions")) =>
        await actions.createVolumeAction(null, createForm()),
    ],
    [
      "updateVolumeAction",
      async (actions: typeof import("./actions")) =>
        await actions.updateVolumeAction(
          null,
          createForm({ volume_id: VOLUME_ID })
        ),
    ],
    [
      "publishVolumeAction",
      async (actions: typeof import("./actions")) =>
        await actions.publishVolumeAction(
          null,
          formData({ published: "1", volume_id: VOLUME_ID })
        ),
    ],
    [
      "setVolumeEpisodesAction",
      async (actions: typeof import("./actions")) =>
        await actions.setVolumeEpisodesAction(
          null,
          formData({
            episode_ids: JSON.stringify([EPISODE_ONE, EPISODE_TWO]),
            volume_id: VOLUME_ID,
          })
        ),
    ],
    [
      "setVolumeBookstoreLinksAction",
      async (actions: typeof import("./actions")) =>
        await actions.setVolumeBookstoreLinksAction(
          null,
          linksForm([{ label: "Bookstore", url: "https://books.example.com" }])
        ),
    ],
    [
      "reorderVolumesAction",
      async (actions: typeof import("./actions")) =>
        await actions.reorderVolumesAction(
          formData({
            expected_ids: JSON.stringify([VOLUME_ID, OTHER_VOLUME_ID]),
            ids: JSON.stringify([OTHER_VOLUME_ID, VOLUME_ID]),
          })
        ),
    ],
    [
      "updateVolumeCoverAction",
      async (actions: typeof import("./actions")) =>
        await actions.updateVolumeCoverAction(
          null,
          formData({
            clear_eye_catch_image: "0",
            eye_catch_image: coverFile(),
            volume_id: VOLUME_ID,
          })
        ),
    ],
    [
      "updateVolumeCoverAction clearing the cover",
      async (actions: typeof import("./actions")) =>
        await actions.updateVolumeCoverAction(
          null,
          formData({ clear_eye_catch_image: "1", volume_id: VOLUME_ID })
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
