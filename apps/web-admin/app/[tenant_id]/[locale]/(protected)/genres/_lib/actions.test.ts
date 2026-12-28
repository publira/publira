import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  endSessionOnce,
  expectSignInRedirect,
} from "#lib/auth-session.testing";
import type { GenreItem } from "#lib/genre";

const TENANT_ID = "0194f3c0-0000-7000-8000-000000000001";

const {
  mockAssertSameOrigin,
  mockCreateGenre,
  mockDeleteGenre,
  mockGetAccessToken,
  mockReorderGenres,
  mockSaveGenreNames,
  mockUpdateGenre,
  mockUpdateTag,
  mockUploadGenreEyeCatchAspectImage,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockCreateGenre: vi.fn(),
  mockDeleteGenre: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockReorderGenres: vi.fn(),
  mockSaveGenreNames: vi.fn(),
  mockUpdateGenre: vi.fn(),
  mockUpdateTag: vi.fn(),
  mockUploadGenreEyeCatchAspectImage: vi.fn(),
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

vi.mock("#lib/genre", () => ({
  createGenre: mockCreateGenre,
  deleteGenre: mockDeleteGenre,
  genresCacheTag: (tenantId: string) => `tenant:${tenantId}:console-genres`,
  reorderGenres: mockReorderGenres,
  saveGenreNames: mockSaveGenreNames,
  updateGenre: mockUpdateGenre,
  uploadGenreEyeCatchAspectImage: mockUploadGenreEyeCatchAspectImage,
}));

const variant = {
  contentType: "image/webp",
  fileSizeBytes: 1024n,
  height: 1200,
  label: "square_1200w",
  url: "https://cdn.example.com/genres/GENRE001/square.webp",
  variantType: "square",
  width: 1200,
};

const savedGenre = (overrides: Partial<GenreItem> = {}) => ({
  eyeCatchImageUpdatedAt: "2026-09-26T00:00:00Z",
  eyeCatchImageVariants: [variant],
  id: "018f0e6a-6000-7000-8000-000000000001",
  name: "Fantasy",
  slug: "fantasy",
  ...overrides,
});

const eyeCatchFormData = (fields: Record<string, string | File> = {}) => {
  const formData = new FormData();
  formData.set("tenant_id", TENANT_ID);
  formData.set("genre_id", "018f0e6a-6000-7000-8000-000000000001");
  formData.set("clear_eye_catch_image", "0");
  formData.set("current_eye_catch_image_updated_at", "");

  for (const [name, value] of Object.entries(fields)) {
    formData.set(name, value);
  }

  return formData;
};

const aspectFormData = (fields: Record<string, string | File> = {}) => {
  const formData = new FormData();
  formData.set("tenant_id", TENANT_ID);
  formData.set("genre_id", "018f0e6a-6000-7000-8000-000000000001");
  formData.set("variant_type", "square");

  for (const [name, value] of Object.entries(fields)) {
    formData.set(name, value);
  }

  return formData;
};

const imageFile = () =>
  new File([new Uint8Array([1, 2, 3])], "cover.png", { type: "image/png" });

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

/** A genre form with a field per language, the default one first. */
const namesFormData = (
  names: Record<string, string>,
  savedNames: Record<string, string> = {}
) => {
  const formData = new FormData();
  formData.set("tenant_id", TENANT_ID);
  formData.set("genre_id", "018f0e6a-6000-7000-8000-000000000001");
  formData.set("default_locale", "en");

  for (const [code, name] of Object.entries(names)) {
    formData.set(`name.${code}`, name);
  }

  for (const [code, name] of Object.entries(savedNames)) {
    formData.set(`saved_name.${code}`, name);
  }

  return formData;
};

describe("createGenreAction", () => {
  it("refuses a genre without a name in the default language", async () => {
    const { createGenreAction } = await import("./actions");

    const result = await createGenreAction(
      null,
      namesFormData({ en: "  ", ja: "Fantaji" })
    );

    expect(result).toEqual({
      fieldErrors: { "name.en": "Genre name is required." },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockCreateGenre).not.toHaveBeenCalled();
    expect(mockSaveGenreNames).not.toHaveBeenCalled();
  });

  it("creates the genre in the default language and adds the other names it was given", async () => {
    mockCreateGenre.mockResolvedValueOnce({ genre: savedGenre(), ok: true });
    mockSaveGenreNames.mockResolvedValueOnce({ ok: true });

    const { createGenreAction } = await import("./actions");

    const result = await createGenreAction(
      null,
      namesFormData({ en: " Fantasy ", ja: "Fantaji", ko: "" })
    );

    expect(mockCreateGenre).toHaveBeenCalledWith(
      { name: "Fantasy", tenantId: TENANT_ID, translationLocale: "en" },
      "en"
    );
    expect(mockSaveGenreNames).toHaveBeenCalledWith(
      {
        id: "018f0e6a-6000-7000-8000-000000000001",
        names: [{ name: "Fantaji", translationLocale: "ja" }],
        removedLocales: [],
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(result).toEqual({ message: "Genre created.", ok: true });
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-genres`
    );
  });

  it("says the genre exists when one of its other names was refused", async () => {
    mockCreateGenre.mockResolvedValueOnce({ genre: savedGenre(), ok: true });
    mockSaveGenreNames.mockResolvedValueOnce({
      message: "Could not save the genre. Please try again later.",
      ok: false,
    });

    const { createGenreAction } = await import("./actions");

    const result = await createGenreAction(
      null,
      namesFormData({ en: "Fantasy", ja: "Fantaji" })
    );

    expect(result).toEqual({
      message:
        "The genre was created, but not every name was saved. Could not save the genre. Please try again later. Open it with Edit to add the rest.",
      ok: false,
    });
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-genres`
    );
  });
});

describe("renameGenreAction", () => {
  it("refuses to empty the default language's name", async () => {
    const { renameGenreAction } = await import("./actions");

    const result = await renameGenreAction(
      null,
      namesFormData({ en: "", ja: "Fantaji" }, { en: "Fantasy", ja: "Fantaji" })
    );

    expect(result).toEqual({
      fieldErrors: { "name.en": "Genre name is required." },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockSaveGenreNames).not.toHaveBeenCalled();
  });

  it("writes the names that changed and removes the ones emptied", async () => {
    mockSaveGenreNames.mockResolvedValueOnce({ ok: true });

    const { renameGenreAction } = await import("./actions");

    const result = await renameGenreAction(
      null,
      namesFormData(
        { en: "Fantasy", ja: "Fantaji", ko: "" },
        { en: "Fantasy", ko: "Fantasia" }
      )
    );

    expect(mockSaveGenreNames).toHaveBeenCalledWith(
      {
        id: "018f0e6a-6000-7000-8000-000000000001",
        names: [{ name: "Fantaji", translationLocale: "ja" }],
        removedLocales: ["ko"],
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(result).toEqual({ message: "Genre updated.", ok: true });
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-genres`
    );
  });

  it("writes the one name a form without languages posts in the default language", async () => {
    mockSaveGenreNames.mockResolvedValueOnce({ ok: true });
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("genre_id", "018f0e6a-6000-7000-8000-000000000001");
    formData.set("name", "Mystery");
    formData.set("saved_name", "Fantasy");

    const { renameGenreAction } = await import("./actions");
    await renameGenreAction(null, formData);

    expect(mockSaveGenreNames).toHaveBeenCalledWith(
      {
        id: "018f0e6a-6000-7000-8000-000000000001",
        names: [{ name: "Mystery", translationLocale: undefined }],
        removedLocales: [],
        tenantId: TENANT_ID,
      },
      "en"
    );
  });

  it("clears the list when a name was written before another was refused", async () => {
    mockSaveGenreNames.mockResolvedValueOnce({
      message: "A genre with this name already exists.",
      ok: false,
    });

    const { renameGenreAction } = await import("./actions");

    const result = await renameGenreAction(
      null,
      namesFormData({ en: "Mystery", ja: "Fantaji" })
    );

    expect(result).toEqual({
      message: "A genre with this name already exists.",
      ok: false,
    });
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-genres`
    );
  });

  it("clears the list when a later write throws, and passes the error on", async () => {
    const error = new Error("unclassified");
    mockSaveGenreNames.mockRejectedValueOnce(error);

    const { renameGenreAction } = await import("./actions");
    await expect(
      renameGenreAction(null, namesFormData({ en: "Mystery", ja: "Fantaji" }))
    ).rejects.toBe(error);
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-genres`
    );
  });
});

const GENRE_ID = "018f0e6a-6000-7000-8000-000000000001";
const OTHER_GENRE_ID = "018f0e6a-6000-7000-8000-000000000002";

const deleteFormData = (genreId: string) => {
  const formData = new FormData();
  formData.set("tenant_id", TENANT_ID);
  formData.set("genre_id", genreId);

  return formData;
};

const orderFormData = (ids: string[], expectedIds: string[]) => {
  const formData = new FormData();
  formData.set("tenant_id", TENANT_ID);
  formData.set("ids", JSON.stringify(ids));
  formData.set("expected_ids", JSON.stringify(expectedIds));

  return formData;
};

describe("deleteGenreAction", () => {
  it("deletes the genre and clears the genre list", async () => {
    mockDeleteGenre.mockResolvedValueOnce({ ok: true });

    const { deleteGenreAction } = await import("./actions");
    const result = await deleteGenreAction(null, deleteFormData(GENRE_ID));

    expect(result).toEqual({ message: "Genre deleted.", ok: true });
    expect(mockDeleteGenre).toHaveBeenCalledWith(
      { id: GENRE_ID, tenantId: TENANT_ID },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-genres`
    );
  });

  it("refuses a form that does not say which genre before calling the API", async () => {
    const { deleteGenreAction } = await import("./actions");
    const result = await deleteGenreAction(null, deleteFormData(""));

    expect(result).toEqual({
      message: "The genre ID to update is missing.",
      ok: false,
    });
    expect(mockDeleteGenre).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("passes on the API's refusal and clears nothing", async () => {
    mockDeleteGenre.mockResolvedValueOnce({
      message: "Could not delete the genre.",
      ok: false,
    });

    const { deleteGenreAction } = await import("./actions");
    const result = await deleteGenreAction(null, deleteFormData(GENRE_ID));

    expect(result).toEqual({
      message: "Could not delete the genre.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("reorderGenresAction", () => {
  it("writes the new order beside the one it replaces and clears the genre list", async () => {
    mockReorderGenres.mockResolvedValueOnce({ ok: true });

    const { reorderGenresAction } = await import("./actions");

    const result = await reorderGenresAction(
      orderFormData([OTHER_GENRE_ID, GENRE_ID], [GENRE_ID, OTHER_GENRE_ID])
    );

    expect(result).toEqual({ ok: true });
    expect(mockReorderGenres).toHaveBeenCalledWith(
      {
        expectedIds: [GENRE_ID, OTHER_GENRE_ID],
        ids: [OTHER_GENRE_ID, GENRE_ID],
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-genres`
    );
  });

  it("refuses an order that lost a genre before calling the API", async () => {
    const { reorderGenresAction } = await import("./actions");

    const result = await reorderGenresAction(
      orderFormData([GENRE_ID], [GENRE_ID, OTHER_GENRE_ID])
    );

    expect(result).toEqual({
      message: "Could not change the genre order. Please try again later.",
      ok: false,
    });
    expect(mockReorderGenres).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("passes on the API's refusal and clears nothing", async () => {
    mockReorderGenres.mockResolvedValueOnce({
      message: "The genres changed since the page was opened.",
      ok: false,
    });

    const { reorderGenresAction } = await import("./actions");

    const result = await reorderGenresAction(
      orderFormData([OTHER_GENRE_ID, GENRE_ID], [GENRE_ID, OTHER_GENRE_ID])
    );

    expect(result).toEqual({
      message: "The genres changed since the page was opened.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("updateGenreEyeCatchAction", () => {
  it("sends the picked image without a name, so every name stays as it is", async () => {
    mockUpdateGenre.mockResolvedValueOnce({ genre: savedGenre(), ok: true });

    const { updateGenreEyeCatchAction } = await import("./actions");

    const result = await updateGenreEyeCatchAction(
      null,
      eyeCatchFormData({ eye_catch_image: imageFile() })
    );

    expect(mockUpdateGenre).toHaveBeenCalledWith(
      {
        clearEyeCatchImage: false,
        eyeCatchImageContentType: "image/png",
        eyeCatchImageData: new Uint8Array([1, 2, 3]),
        id: "018f0e6a-6000-7000-8000-000000000001",
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(result).toEqual({ message: "Cover image updated.", ok: true });
  });

  it("refuses a save with neither an image nor the removal without calling the API", async () => {
    const { updateGenreEyeCatchAction } = await import("./actions");
    const result = await updateGenreEyeCatchAction(null, eyeCatchFormData());

    expect(mockUpdateGenre).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(result).toEqual({
      message: "Select an image or choose to remove it.",
      ok: false,
    });
  });

  it("clears the genre list the storefront and the console read", async () => {
    mockUpdateGenre.mockResolvedValueOnce({ genre: savedGenre(), ok: true });

    const { updateGenreEyeCatchAction } = await import("./actions");
    await updateGenreEyeCatchAction(
      null,
      eyeCatchFormData({ eye_catch_image: imageFile() })
    );

    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-genres`
    );
  });

  it("asks for the removal without an image", async () => {
    mockUpdateGenre.mockResolvedValueOnce({
      genre: savedGenre({
        eyeCatchImageUpdatedAt: "",
        eyeCatchImageVariants: [],
      }),
      ok: true,
    });

    const { updateGenreEyeCatchAction } = await import("./actions");

    const result = await updateGenreEyeCatchAction(
      null,
      eyeCatchFormData({ clear_eye_catch_image: "1" })
    );

    expect(mockUpdateGenre.mock.calls[0]?.[0]).toMatchObject({
      clearEyeCatchImage: true,
      eyeCatchImageData: undefined,
    });
    expect(result?.ok).toBe(true);
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-genres`
    );
  });

  it("reports an upload that came back without generated images, and clears the list the save changed", async () => {
    mockUpdateGenre.mockResolvedValueOnce({
      genre: savedGenre({ eyeCatchImageVariants: [] }),
      ok: true,
    });

    const { updateGenreEyeCatchAction } = await import("./actions");

    const result = await updateGenreEyeCatchAction(
      null,
      eyeCatchFormData({ eye_catch_image: imageFile() })
    );

    expect(result).toEqual({
      message:
        "The upload was accepted, but generated images could not be confirmed. Please try again.",
      ok: false,
    });
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-genres`
    );
  });

  it("reports an upload that left the saved timestamp where it was, and clears the list the save changed", async () => {
    mockUpdateGenre.mockResolvedValueOnce({ genre: savedGenre(), ok: true });

    const { updateGenreEyeCatchAction } = await import("./actions");

    const result = await updateGenreEyeCatchAction(
      null,
      eyeCatchFormData({
        current_eye_catch_image_updated_at: "2026-09-26T00:00:00Z",
        eye_catch_image: imageFile(),
      })
    );

    expect(result?.ok).toBe(false);
    expect(result?.message).toBe(
      "The upload has not been applied. Select the image again and try again."
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-genres`
    );
  });

  it("clears no cache when the API refuses the save", async () => {
    mockUpdateGenre.mockResolvedValueOnce({
      message: "Could not save the genre. Please try again later.",
      ok: false,
    });

    const { updateGenreEyeCatchAction } = await import("./actions");

    const result = await updateGenreEyeCatchAction(
      null,
      eyeCatchFormData({ eye_catch_image: imageFile() })
    );

    expect(result).toEqual({
      message: "Could not save the genre. Please try again later.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("uploadGenreEyeCatchAspectImageAction", () => {
  it("replaces one ratio and clears the genre list", async () => {
    mockUploadGenreEyeCatchAspectImage.mockResolvedValueOnce({
      genre: savedGenre(),
      ok: true,
    });

    const { uploadGenreEyeCatchAspectImageAction } = await import("./actions");

    const result = await uploadGenreEyeCatchAspectImageAction(
      null,
      aspectFormData({ aspect_image: imageFile(), crop: "0,0,1200,1200" })
    );

    expect(mockUploadGenreEyeCatchAspectImage).toHaveBeenCalledWith(
      {
        crop: { height: 1200, width: 1200, x: 0, y: 0 },
        id: "018f0e6a-6000-7000-8000-000000000001",
        imageContentType: "image/png",
        imageData: new Uint8Array([1, 2, 3]),
        tenantId: TENANT_ID,
        variantType: "square",
      },
      "en"
    );
    expect(result).toEqual({
      message: "The image for this ratio was replaced.",
      ok: true,
    });
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-genres`
    );
  });

  it("asks for an image before calling the API", async () => {
    const { uploadGenreEyeCatchAspectImageAction } = await import("./actions");

    const result = await uploadGenreEyeCatchAspectImageAction(
      null,
      aspectFormData()
    );

    expect(result).toEqual({
      message: "Select an image to upload.",
      ok: false,
    });
    expect(mockUploadGenreEyeCatchAspectImage).not.toHaveBeenCalled();
  });

  it("names the minimum of the ratio a refused image was sent for", async () => {
    mockUploadGenreEyeCatchAspectImage.mockResolvedValueOnce({
      imageRejected: true,
      ok: false,
    });

    const { uploadGenreEyeCatchAspectImageAction } = await import("./actions");

    const result = await uploadGenreEyeCatchAspectImageAction(
      null,
      aspectFormData({ aspect_image: imageFile() })
    );

    expect(result).toEqual({
      message:
        "Check the image. For this ratio, choose a JPEG, PNG, or WebP image no larger than 10MB and at least 1200x1200px, then try again.",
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

describe("the genre eye-catch upload", () => {
  const uploads = [
    {
      name: "updateGenreEyeCatchAction",
      api: mockUpdateGenre,
      run: async (actions: typeof import("./actions"), file: File) =>
        await actions.updateGenreEyeCatchAction(
          null,
          eyeCatchFormData({ eye_catch_image: file })
        ),
    },
    {
      name: "uploadGenreEyeCatchAspectImageAction",
      api: mockUploadGenreEyeCatchAspectImage,
      run: async (actions: typeof import("./actions"), file: File) =>
        await actions.uploadGenreEyeCatchAspectImageAction(
          null,
          aspectFormData({ aspect_image: file })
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
    "$name refuses a format other than JPEG, PNG, or WebP without calling the API",
    async ({ api, run }) => {
      const file = new File(["<svg></svg>"], "image.svg", {
        type: "image/svg+xml",
      });

      const result = await run(await import("./actions"), file);

      expect(result).toMatchObject({
        message: "Select a JPEG, PNG, or WebP image.",
        ok: false,
      });
      expect(api).not.toHaveBeenCalled();
    }
  );

  it.each(uploads)(
    "$name reads the image only once the session is confirmed",
    async (upload) => {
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

const expectNothingSent = () => {
  expect(mockCreateGenre).not.toHaveBeenCalled();
  expect(mockSaveGenreNames).not.toHaveBeenCalled();
  expect(mockDeleteGenre).not.toHaveBeenCalled();
  expect(mockReorderGenres).not.toHaveBeenCalled();
  expect(mockUpdateGenre).not.toHaveBeenCalled();
  expect(mockUploadGenreEyeCatchAspectImage).not.toHaveBeenCalled();
};

describe("a write the request may not make", () => {
  const writes = [
    [
      "createGenreAction",
      async (actions: typeof import("./actions")) =>
        await actions.createGenreAction(null, namesFormData({ en: "Fantasy" })),
    ],
    [
      "renameGenreAction",
      async (actions: typeof import("./actions")) =>
        await actions.renameGenreAction(
          null,
          namesFormData({ en: "High fantasy" }, { en: "Fantasy" })
        ),
    ],
    [
      "deleteGenreAction",
      async (actions: typeof import("./actions")) =>
        await actions.deleteGenreAction(null, deleteFormData(GENRE_ID)),
    ],
    [
      "reorderGenresAction",
      async (actions: typeof import("./actions")) =>
        await actions.reorderGenresAction(
          orderFormData([GENRE_ID], [GENRE_ID])
        ),
    ],
    [
      "updateGenreEyeCatchAction",
      async (actions: typeof import("./actions")) =>
        await actions.updateGenreEyeCatchAction(
          null,
          eyeCatchFormData({ eye_catch_image: imageFile() })
        ),
    ],
    [
      "uploadGenreEyeCatchAspectImageAction",
      async (actions: typeof import("./actions")) =>
        await actions.uploadGenreEyeCatchAspectImageAction(
          null,
          aspectFormData({ aspect_image: imageFile() })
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
      expect(mockUpdateTag).not.toHaveBeenCalled();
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
