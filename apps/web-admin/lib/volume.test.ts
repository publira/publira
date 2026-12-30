import {
  BadRequestSchema,
  Code,
  ConnectError,
  ErrorInfoSchema,
} from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";

import type * as VolumeModule from "./volume";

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
  mockCreateVolume,
  mockDeleteVolumeCoverImage,
  mockGetAccessToken,
  mockListVolumes,
  mockPublishVolume,
  mockReorderVolumes,
  mockSetVolumeBookstoreLinks,
  mockSetVolumeEpisodes,
  mockUpdateVolume,
  mockUploadVolumeCoverImage,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockCreateVolume: vi.fn(),
  mockDeleteVolumeCoverImage: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockListVolumes: vi.fn(),
  mockPublishVolume: vi.fn(),
  mockReorderVolumes: vi.fn(),
  mockSetVolumeBookstoreLinks: vi.fn(),
  mockSetVolumeEpisodes: vi.fn(),
  mockUpdateVolume: vi.fn(),
  mockUploadVolumeCoverImage: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

vi.mock("./session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("./api-client", () => ({
  apiClient: {
    series: {
      createVolume: mockCreateVolume,
      deleteVolumeCoverImage: mockDeleteVolumeCoverImage,
      listVolumes: mockListVolumes,
      publishVolume: mockPublishVolume,
      reorderVolumes: mockReorderVolumes,
      setVolumeBookstoreLinks: mockSetVolumeBookstoreLinks,
      setVolumeEpisodes: mockSetVolumeEpisodes,
      updateVolume: mockUpdateVolume,
      uploadVolumeCoverImage: mockUploadVolumeCoverImage,
    },
  },
  withServiceHeaders: () => ({
    headers: { Authorization: "Bearer service-token" },
  }),
  withSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
}));

/** The same failure, with the field the API names as the one it refused. */
const invalidField = (field: string) =>
  new ConnectError("invalid", Code.InvalidArgument, undefined, [
    { desc: BadRequestSchema, value: { fieldViolations: [{ field }] } },
  ]);

const SERIES_ID = "018f0e6a-6000-7000-8000-0000000000a1";

const portraitVariant = {
  contentType: "image/webp",
  fileSizeBytes: 2048n,
  height: 1600,
  label: "portrait_1200w",
  url: "https://cdn.example.com/volume-covers/COVER001/portrait.webp",
  variantType: "portrait",
  width: 1200,
};

const rawVolume = {
  bookstoreLinks: [
    { label: "Bookstore A", url: "https://books.example.com/volume-1" },
  ],
  coverImageUpdatedAt: "2099-05-01T00:00:00Z",
  coverImageVariants: [{ ...portraitVariant, fileSizeBytes: 2048n }],
  episodeIds: ["EPISODE001", "EPISODE002"],
  id: "018f0e6a-6000-7000-8000-0000000000b1",
  price: 1200,
  publicId: "VOLUME001",
  published: true,
  publishedAt: "2099-05-01T00:00:00Z",
  title: "Volume 1",
};

const mappedVolume = {
  ...rawVolume,
  coverImageVariants: [portraitVariant],
};

const series = { seriesId: SERIES_ID, tenantId: "TENANT001" };

beforeEach(() => {
  vi.resetModules();
  mockGetAccessToken.mockResolvedValue("session-token");
});

describe("listVolumes", () => {
  it("reads the series' volumes with the service credential, under the series' volume tag", async () => {
    mockListVolumes.mockResolvedValueOnce({ volumes: [rawVolume] });

    const { listVolumes } = await import("./volume");
    const result = await listVolumes({ seriesId: SERIES_ID });

    expect(result).toEqual({ ok: true, volumes: [mappedVolume] });
    expect(mockListVolumes).toHaveBeenCalledWith(
      { seriesId: SERIES_ID, tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer service-token" } }
    );
    expect(mockCacheTag).toHaveBeenCalledWith(
      `tenant:TENANT001:volumes:${SERIES_ID}`
    );
    expect(mockGetAccessToken).not.toHaveBeenCalled();
  });

  it("drops a cover variant the API sent without a URL", async () => {
    mockListVolumes.mockResolvedValueOnce({
      volumes: [
        {
          ...rawVolume,
          coverImageVariants: [
            ...rawVolume.coverImageVariants,
            { ...portraitVariant, label: "portrait_600w", url: "" },
          ],
        },
      ],
    });

    const { listVolumes } = await import("./volume");

    await expect(listVolumes({ seriesId: SERIES_ID })).resolves.toEqual({
      ok: true,
      volumes: [mappedVolume],
    });
  });

  it("confirms the operator of the screen's tenant before listVolumes reads anything", async () => {
    const redirect = new Error("NEXT_REDIRECT");
    mockVerifyAdminPageSession.mockRejectedValueOnce(redirect);

    const { listVolumes } = await import("./volume");

    await expect(listVolumes({ seriesId: SERIES_ID })).rejects.toBe(redirect);
    expect(mockListVolumes).not.toHaveBeenCalled();
  });

  it("reports a failed read as a message and drops the cache entry", async () => {
    mockListVolumes.mockRejectedValue(
      new ConnectError("upstream is down", Code.Unavailable)
    );

    const { listVolumes } = await import("./volume");

    await expect(listVolumes({ seriesId: SERIES_ID })).resolves.toMatchObject({
      ok: false,
      volumes: [],
    });
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("throws an error it cannot classify only outside the cache scope", async () => {
    mockListVolumes.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    const { listVolumes } = await import("./volume");

    await expect(listVolumes({ seriesId: SERIES_ID })).rejects.toThrow(Error);
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });
});

describe("getVolume", () => {
  it("picks the volume out of the list by its public id, beside the rest", async () => {
    mockListVolumes.mockResolvedValueOnce({ volumes: [rawVolume] });

    const { getVolume } = await import("./volume");

    await expect(
      getVolume({ seriesId: SERIES_ID, publicId: "VOLUME001" })
    ).resolves.toEqual({
      ok: true,
      volume: mappedVolume,
      volumes: [mappedVolume],
    });
  });

  it("reports a volume the series does not hold as not found", async () => {
    mockListVolumes.mockResolvedValueOnce({ volumes: [rawVolume] });

    const { getVolume } = await import("./volume");

    await expect(
      getVolume({ seriesId: SERIES_ID, publicId: "VOLUME999" })
    ).resolves.toEqual({ notFound: true, ok: false });
  });
});

describe("createVolume", () => {
  const input = {
    currency: "JPY",
    price: 1200,
    seriesId: SERIES_ID,
    tenantId: "TENANT001",
    title: "Volume 1",
  };

  it("sends the title, the price, and its currency with the operator's session", async () => {
    mockCreateVolume.mockResolvedValueOnce({ volume: rawVolume });

    const { createVolume } = await import("./volume");

    await expect(createVolume(input, "en")).resolves.toEqual({
      ok: true,
      volume: mappedVolume,
    });
    expect(mockCreateVolume).toHaveBeenCalledWith(
      {
        currency: "JPY",
        price: 1200,
        seriesId: SERIES_ID,
        tenant: { tenantId: "TENANT001" },
        title: "Volume 1",
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("words the series' volume limit", async () => {
    mockCreateVolume.mockRejectedValue(
      new ConnectError("too many", Code.FailedPrecondition)
    );

    const { createVolume } = await import("./volume");

    await expect(createVolume(input, "en")).resolves.toEqual({
      message: "This series already holds as many volumes as it may.",
      ok: false,
    });
  });

  it("words a currency the tenant no longer sells in", async () => {
    mockCreateVolume.mockRejectedValue(invalidField("currency"));

    const { createVolume } = await import("./volume");

    await expect(createVolume(input, "en")).resolves.toEqual({
      message:
        "The tenant's currency changed after this form was opened. Reload the page and enter the price again.",
      ok: false,
    });
  });

  it("words a refused price", async () => {
    mockCreateVolume.mockRejectedValue(invalidField("price"));

    const { createVolume } = await import("./volume");

    await expect(createVolume(input, "en")).resolves.toEqual({
      message:
        "Enter a price above 0, with no more decimal places than the tenant's currency has.",
      ok: false,
    });
  });

  it("reports a save answered without a volume as failed", async () => {
    mockCreateVolume.mockResolvedValueOnce({});

    const { createVolume } = await import("./volume");

    await expect(createVolume(input, "en")).resolves.toEqual({
      message: "Could not save the volume. Please try again later.",
      ok: false,
    });
  });

  it("refuses a save without a session before calling the API", async () => {
    mockGetAccessToken.mockResolvedValue("");

    const { createVolume } = await import("./volume");

    await expect(createVolume(input, "en")).resolves.toEqual({
      message: "Your session is no longer valid. Please sign in again.",
      ok: false,
    });
    expect(mockCreateVolume).not.toHaveBeenCalled();
  });
});

describe("updateVolume", () => {
  const input = {
    currency: "JPY",
    id: rawVolume.id,
    price: 1200,
    tenantId: "TENANT001",
    title: "Volume 1",
  };

  it("sends the title, the price, and its currency for the volume", async () => {
    mockUpdateVolume.mockResolvedValueOnce({ volume: rawVolume });

    const { updateVolume } = await import("./volume");

    await expect(updateVolume(input, "en")).resolves.toEqual({
      ok: true,
      volume: mappedVolume,
    });
    expect(mockUpdateVolume).toHaveBeenCalledWith(
      {
        currency: "JPY",
        price: 1200,
        tenant: { tenantId: "TENANT001" },
        title: "Volume 1",
        volumeId: rawVolume.id,
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it.each([
    [
      "currency",
      "The tenant's currency changed after this form was opened. Reload the page and enter the price again.",
    ],
    [
      "price",
      "Enter a price above 0, with no more decimal places than the tenant's currency has.",
    ],
    ["title", "Enter a title of at most 255 characters."],
    ["volume_id", "Please check the information you entered."],
  ])("words a refused %s", async (field, message) => {
    mockUpdateVolume.mockRejectedValueOnce(invalidField(field));

    const { updateVolume } = await import("./volume");

    await expect(updateVolume(input, "en")).resolves.toEqual({
      message,
      ok: false,
    });
  });
});

describe("publishVolume", () => {
  it.each([true, false])(
    "sends whether the volume is on sale (%s)",
    async (published) => {
      mockPublishVolume.mockResolvedValueOnce({
        volume: { ...rawVolume, published },
      });

      const { publishVolume } = await import("./volume");

      await expect(
        publishVolume(
          { published, id: rawVolume.id, tenantId: "TENANT001" },
          "en"
        )
      ).resolves.toEqual({ ok: true, volume: { ...mappedVolume, published } });
      expect(mockPublishVolume).toHaveBeenCalledWith(
        {
          published,
          tenant: { tenantId: "TENANT001" },
          volumeId: rawVolume.id,
        },
        { headers: { Authorization: "Bearer session-token" } }
      );
    }
  );

  it("words the refusal of a volume holding no episodes", async () => {
    mockPublishVolume.mockRejectedValue(
      new ConnectError("empty", Code.FailedPrecondition)
    );

    const { publishVolume } = await import("./volume");

    await expect(
      publishVolume(
        { id: rawVolume.id, published: true, tenantId: "TENANT001" },
        "en"
      )
    ).resolves.toEqual({
      message: "Add an episode to the volume before putting it on sale.",
      ok: false,
    });
  });
});

describe("setVolumeEpisodes", () => {
  it("sends the whole list in its order", async () => {
    mockSetVolumeEpisodes.mockResolvedValueOnce({ volume: rawVolume });

    const { setVolumeEpisodes } = await import("./volume");

    await setVolumeEpisodes(
      {
        episodeIds: ["EPISODE002", "EPISODE001"],
        id: rawVolume.id,
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(mockSetVolumeEpisodes).toHaveBeenCalledWith(
      {
        episodeIds: ["EPISODE002", "EPISODE001"],
        tenant: { tenantId: "TENANT001" },
        volumeId: rawVolume.id,
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("words a list composed from a screen that no longer matches", async () => {
    mockSetVolumeEpisodes.mockRejectedValue(
      new ConnectError("taken", Code.FailedPrecondition)
    );

    const { setVolumeEpisodes } = await import("./volume");

    await expect(
      setVolumeEpisodes(
        { episodeIds: ["EPISODE001"], id: rawVolume.id, tenantId: "TENANT001" },
        "en"
      )
    ).resolves.toEqual({
      message:
        "Another volume now holds one of these episodes, or an episode was taken out of a volume that has been on sale. Reload the page and try again.",
      ok: false,
    });
  });
});

describe("setVolumeBookstoreLinks", () => {
  const links = [
    { label: "Bookstore A", url: "https://books.example.com/volume-1" },
    { label: "Bookstore B", url: "https://shop.example.net/v1" },
  ];

  it("sends the whole list in its order", async () => {
    mockSetVolumeBookstoreLinks.mockResolvedValueOnce({
      volume: { ...rawVolume, bookstoreLinks: links },
    });

    const { setVolumeBookstoreLinks } = await import("./volume");

    await expect(
      setVolumeBookstoreLinks(
        { bookstoreLinks: links, id: rawVolume.id, tenantId: "TENANT001" },
        "en"
      )
    ).resolves.toEqual({
      ok: true,
      volume: { ...mappedVolume, bookstoreLinks: links },
    });
    expect(mockSetVolumeBookstoreLinks).toHaveBeenCalledWith(
      {
        bookstoreLinks: links,
        tenant: { tenantId: "TENANT001" },
        volumeId: rawVolume.id,
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("places a refused field on the row the API names", async () => {
    mockSetVolumeBookstoreLinks.mockRejectedValue(
      invalidField("bookstore_links[1].url")
    );

    const { setVolumeBookstoreLinks } = await import("./volume");

    const message =
      "Enter a URL that starts with https:// and is at most 2,048 characters for link 2.";

    await expect(
      setVolumeBookstoreLinks(
        { bookstoreLinks: links, id: rawVolume.id, tenantId: "TENANT001" },
        "en"
      )
    ).resolves.toEqual({
      message,
      fieldErrors: { "bookstore_links[1].url": message },
      ok: false,
    });
  });

  it("words a list longer than a volume carries", async () => {
    mockSetVolumeBookstoreLinks.mockRejectedValue(
      invalidField("bookstore_links")
    );

    const { setVolumeBookstoreLinks } = await import("./volume");

    await expect(
      setVolumeBookstoreLinks(
        { bookstoreLinks: links, id: rawVolume.id, tenantId: "TENANT001" },
        "en"
      )
    ).resolves.toEqual({
      message: "A volume can have up to 10 bookstore links.",
      ok: false,
    });
  });
});

describe("reorderVolumes", () => {
  it("sends the new order beside the one it was composed from", async () => {
    mockReorderVolumes.mockResolvedValueOnce({ volumes: [] });

    const { reorderVolumes } = await import("./volume");

    await expect(
      reorderVolumes(
        { ...series, expectedIds: ["A", "B"], ids: ["B", "A"] },
        "en"
      )
    ).resolves.toEqual({ ok: true });
    expect(mockReorderVolumes).toHaveBeenCalledWith(
      {
        expectedVolumeIds: ["A", "B"],
        seriesId: SERIES_ID,
        tenant: { tenantId: "TENANT001" },
        volumeIds: ["B", "A"],
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("words an order someone else changed meanwhile", async () => {
    mockReorderVolumes.mockRejectedValue(
      new ConnectError("changed", Code.FailedPrecondition)
    );

    const { reorderVolumes } = await import("./volume");

    await expect(
      reorderVolumes(
        { ...series, expectedIds: ["A", "B"], ids: ["B", "A"] },
        "en"
      )
    ).resolves.toEqual({
      conflict: true,
      message:
        "The volume order changed somewhere else, so your new order was not saved. The list now shows the current order.",
      ok: false,
    });
  });

  it("refuses a new order without a session before calling the API", async () => {
    mockGetAccessToken.mockResolvedValue("");

    const { reorderVolumes } = await import("./volume");

    await expect(
      reorderVolumes(
        { ...series, expectedIds: ["A", "B"], ids: ["B", "A"] },
        "en"
      )
    ).resolves.toEqual({
      conflict: false,
      message: "Your session is no longer valid. Please sign in again.",
      ok: false,
    });
    expect(mockReorderVolumes).not.toHaveBeenCalled();
  });
});

describe("uploadVolumeCoverImage", () => {
  it("sends the image and its type for the volume", async () => {
    mockUploadVolumeCoverImage.mockResolvedValueOnce({ volume: rawVolume });

    const { uploadVolumeCoverImage } = await import("./volume");

    await expect(
      uploadVolumeCoverImage(
        {
          id: rawVolume.id,
          imageContentType: "image/png",
          imageData: new Uint8Array([1]),
          tenantId: "TENANT001",
        },
        "en"
      )
    ).resolves.toEqual({ ok: true, volume: mappedVolume });
    expect(mockUploadVolumeCoverImage).toHaveBeenCalledWith(
      {
        imageContentType: "image/png",
        imageData: new Uint8Array([1]),
        tenant: { tenantId: "TENANT001" },
        volumeId: rawVolume.id,
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("says no image storage has been set up", async () => {
    mockUploadVolumeCoverImage.mockRejectedValueOnce(
      new ConnectError("no storage", Code.FailedPrecondition, undefined, [
        {
          desc: ErrorInfoSchema,
          value: { domain: "publira", reason: "STORAGE_NOT_CONFIGURED" },
        },
      ])
    );

    const { uploadVolumeCoverImage } = await import("./volume");

    await expect(
      uploadVolumeCoverImage(
        {
          id: rawVolume.id,
          imageData: new Uint8Array([1]),
          tenantId: "TENANT001",
        },
        "en"
      )
    ).resolves.toEqual({
      message:
        "Images cannot be uploaded because image storage has not been set up on the platform yet. Ask a platform operator to set it up.",
      ok: false,
    });
  });

  it("words an image the API refused", async () => {
    mockUploadVolumeCoverImage.mockRejectedValue(invalidField("image_data"));

    const { uploadVolumeCoverImage } = await import("./volume");

    await expect(
      uploadVolumeCoverImage(
        {
          id: rawVolume.id,
          imageData: new Uint8Array([1]),
          tenantId: "TENANT001",
        },
        "en"
      )
    ).resolves.toEqual({
      message:
        "Check the image. Choose an image no larger than 10MB and at least 2400x3200px, then try again.",
      ok: false,
    });
  });

  it("names the formats the install takes when it refuses the format", async () => {
    mockUploadVolumeCoverImage.mockRejectedValue(
      invalidField("image_content_type")
    );

    const { uploadVolumeCoverImage } = await import("./volume");

    await expect(
      uploadVolumeCoverImage(
        {
          id: rawVolume.id,
          imageData: new Uint8Array([1]),
          tenantId: "TENANT001",
        },
        "en"
      )
    ).resolves.toEqual({
      message:
        "HEIC, AVIF, and JPEG XL images are not accepted here, because the platform has no image processing service set up. Choose a JPEG, PNG, or WebP image.",
      ok: false,
    });
  });
});

describe("deleteVolumeCoverImage", () => {
  it("removes the cover with the operator's session", async () => {
    mockDeleteVolumeCoverImage.mockResolvedValueOnce({
      volume: { ...rawVolume, coverImageUpdatedAt: "", coverImageVariants: [] },
    });

    const { deleteVolumeCoverImage } = await import("./volume");

    await expect(
      deleteVolumeCoverImage({ id: rawVolume.id, tenantId: "TENANT001" }, "en")
    ).resolves.toEqual({
      ok: true,
      volume: {
        ...mappedVolume,
        coverImageUpdatedAt: "",
        coverImageVariants: [],
      },
    });
    expect(mockDeleteVolumeCoverImage).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" }, volumeId: rawVolume.id },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });
});

describe("every write", () => {
  interface Write {
    /** The answer to a response without the volume; absent where none is read. */
    failure?: string;
    gone: string;
    name: string;
    rpc: Mock;
    write: (lib: typeof VolumeModule) => Promise<{ ok: boolean }>;
  }

  const SERIES_GONE = "This series could not be found.";

  const VOLUME_GONE =
    "This volume could not be found. Reload the page and try again.";

  const volume = { id: rawVolume.id, tenantId: "TENANT001" };

  const writes: Write[] = [
    {
      failure: "Could not save the volume. Please try again later.",
      gone: SERIES_GONE,
      name: "createVolume",
      rpc: mockCreateVolume,
      write: (lib) =>
        lib.createVolume(
          { ...series, currency: "JPY", price: 1200, title: "Volume 1" },
          "en"
        ),
    },
    {
      failure: "Could not save the cover image. Please try again later.",
      gone: VOLUME_GONE,
      name: "deleteVolumeCoverImage",
      rpc: mockDeleteVolumeCoverImage,
      write: (lib) => lib.deleteVolumeCoverImage(volume, "en"),
    },
    {
      failure:
        "Could not change whether the volume is on sale. Please try again later.",
      gone: VOLUME_GONE,
      name: "publishVolume",
      rpc: mockPublishVolume,
      write: (lib) => lib.publishVolume({ ...volume, published: true }, "en"),
    },
    {
      gone: SERIES_GONE,
      name: "reorderVolumes",
      rpc: mockReorderVolumes,
      write: (lib) =>
        lib.reorderVolumes(
          { ...series, expectedIds: ["A", "B"], ids: ["B", "A"] },
          "en"
        ),
    },
    {
      failure: "Could not save the bookstore links. Please try again later.",
      gone: VOLUME_GONE,
      name: "setVolumeBookstoreLinks",
      rpc: mockSetVolumeBookstoreLinks,
      write: (lib) =>
        lib.setVolumeBookstoreLinks({ ...volume, bookstoreLinks: [] }, "en"),
    },
    {
      failure: "Could not save the episodes. Please try again later.",
      gone: VOLUME_GONE,
      name: "setVolumeEpisodes",
      rpc: mockSetVolumeEpisodes,
      write: (lib) =>
        lib.setVolumeEpisodes({ ...volume, episodeIds: [] }, "en"),
    },
    {
      failure: "Could not save the volume. Please try again later.",
      gone: VOLUME_GONE,
      name: "updateVolume",
      rpc: mockUpdateVolume,
      write: (lib) =>
        lib.updateVolume(
          { ...volume, currency: "JPY", price: 1200, title: "Volume 1" },
          "en"
        ),
    },
    {
      failure: "Could not save the cover image. Please try again later.",
      gone: VOLUME_GONE,
      name: "uploadVolumeCoverImage",
      rpc: mockUploadVolumeCoverImage,
      write: (lib) =>
        lib.uploadVolumeCoverImage(
          { ...volume, imageData: new Uint8Array([1]) },
          "en"
        ),
    },
  ];

  it.each(writes)(
    "$name answers a missing session without calling the API",
    async ({ rpc, write }) => {
      mockGetAccessToken.mockResolvedValue("");

      await expect(write(await import("./volume"))).resolves.toMatchObject({
        message: "Your session is no longer valid. Please sign in again.",
        ok: false,
      });
      expect(rpc).not.toHaveBeenCalled();
    }
  );

  it.each(writes)(
    "$name rethrows a session the API rejects",
    async ({ rpc, write }) => {
      const error = new ConnectError("session expired", Code.Unauthenticated);
      rpc.mockRejectedValueOnce(error);

      await expect(write(await import("./volume"))).rejects.toBe(error);
    }
  );

  it.each(writes)(
    "$name rethrows an error it cannot classify",
    async ({ rpc, write }) => {
      const error = new ConnectError("boom", Code.Internal);
      rpc.mockRejectedValueOnce(error);

      await expect(write(await import("./volume"))).rejects.toBe(error);
    }
  );

  it.each(writes)(
    "$name says the series or the volume is gone",
    async ({ gone, rpc, write }) => {
      rpc.mockRejectedValueOnce(new ConnectError("not found", Code.NotFound));

      await expect(write(await import("./volume"))).resolves.toMatchObject({
        message: gone,
        ok: false,
      });
    }
  );

  it.each(writes.filter(({ failure }) => failure !== undefined))(
    "$name reports the failure when the API answers no volume",
    async ({ failure, rpc, write }) => {
      rpc.mockResolvedValueOnce({});

      await expect(write(await import("./volume"))).resolves.toEqual({
        message: failure,
        ok: false,
      });
    }
  );
});
