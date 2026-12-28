import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type * as AuthSessionModule from "#lib/auth-session";
import {
  endSessionOnce,
  expectSignInRedirect,
} from "#lib/auth-session.testing";

const TENANT_ID = "0194f3c0-0000-7000-8000-000000000001";

const {
  mockAssertSameOrigin,
  mockCreateLabel,
  mockDeleteLabel,
  mockGetAccessToken,
  mockGetLabelForTenant,
  mockRedirect,
  mockSaveLabelEyeCatchImage,
  mockUpdateLabel,
  mockUpdateTag,
  mockUploadLabelEyeCatchAspectImage,
  mockVerifyAdminSession,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockCreateLabel: vi.fn(),
  mockDeleteLabel: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockGetLabelForTenant: vi.fn(),
  mockRedirect: vi.fn(),
  mockSaveLabelEyeCatchImage: vi.fn(),
  mockUpdateLabel: vi.fn(),
  mockUpdateTag: vi.fn(),
  mockUploadLabelEyeCatchAspectImage: vi.fn(),
  mockVerifyAdminSession: vi.fn(),
}));

vi.mock("next/headers", async () => {
  const { requestWithoutSession } = await import("#lib/auth-session.testing");

  return requestWithoutSession;
});

vi.mock("#lib/auth-session", async (importOriginal) => ({
  ...(await importOriginal<typeof AuthSessionModule>()),
  verifyAdminSession: mockVerifyAdminSession,
}));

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

vi.mock("#lib/label", () => ({
  createLabel: mockCreateLabel,
  deleteLabel: mockDeleteLabel,
  getLabelForTenant: mockGetLabelForTenant,
  saveLabelEyeCatchImage: mockSaveLabelEyeCatchImage,
  updateLabel: mockUpdateLabel,
  labelCacheTag: (tenantId: string, publicId: string) =>
    `tenant:${tenantId}:console-labels:${publicId}`,
  labelsCacheTag: (tenantId: string) => `tenant:${tenantId}:console-labels`,
  uploadLabelEyeCatchAspectImage: mockUploadLabelEyeCatchAspectImage,
}));

vi.mock("#lib/promotion-code", () => ({
  promotionCodesCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:promotion-codes`,
}));

vi.mock("#lib/series", () => ({
  seriesListCacheTag: (tenantId: string) => `tenant:${tenantId}:console-series`,
}));

const renameFormData = (): FormData => {
  const formData = new FormData();
  formData.set("tenant_id", TENANT_ID);
  formData.set("label_id", "018f0e6a-5000-7000-8000-000000000001");
  formData.set("name", "Renamed label");

  return formData;
};

/** What the eye-catch tab posts: the ids, and the image or its removal. */
const eyeCatchFormData = (fields: Record<string, string | File> = {}) => {
  const formData = new FormData();
  formData.set("tenant_id", TENANT_ID);
  formData.set("label_id", "018f0e6a-5000-7000-8000-000000000001");
  formData.set("label_public_id", "SeedLABLAAA1");
  formData.set("clear_eye_catch_image", "0");

  for (const [name, value] of Object.entries(fields)) {
    formData.set(name, value);
  }

  return formData;
};

const imageFile = () =>
  new File([new Uint8Array([1, 2, 3])], "cover.png", { type: "image/png" });

const variant = {
  contentType: "image/webp",
  fileSizeBytes: 1024n,
  height: 1200,
  label: "square_1200w",
  url: "https://cdn.example.com/labels/SeedLABLAAA1/square.webp",
  variantType: "square",
  width: 1200,
};

// Evaluating the Actions' module graph for the first time takes far longer than
// any test's own work, so it is paid here rather than inside one test's timeout.
beforeAll(async () => {
  await import("./actions");
});

describe("label actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    // `withAdminSessionReauth` resolves the session before the mutation runs;
    // without a token every Action under test would redirect to /login.
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("renaming a label clears the series list, which names each row's label", async () => {
    mockUpdateLabel.mockResolvedValueOnce({
      label: {
        eyeCatchImageUpdatedAt: "",
        eyeCatchImageVariants: [],
        id: "018f0e6a-5000-7000-8000-000000000001",
        name: "Renamed label",
        publicId: "SeedLABLAAA1",
      },
      ok: true,
    });

    const { updateLabelAction } = await import("./actions");
    const result = await updateLabelAction(null, renameFormData());

    expect(result?.ok).toBe(true);
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-labels`
    );
    // The edit addresses the label by its ID; the detail page's cache is
    // filed under the public ID its URL names, which the answer carries.
    expect(mockUpdateLabel.mock.calls[0]?.[0]).toMatchObject({
      id: "018f0e6a-5000-7000-8000-000000000001",
    });
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-labels:SeedLABLAAA1`
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-series`
    );
  });

  it("a saved rename confirms the label was updated", async () => {
    mockUpdateLabel.mockResolvedValueOnce({
      label: {
        eyeCatchImageUpdatedAt: "",
        eyeCatchImageVariants: [],
        id: "018f0e6a-5000-7000-8000-000000000001",
        name: "Renamed label",
        publicId: "SeedLABLAAA1",
      },
      ok: true,
    });

    const { updateLabelAction } = await import("./actions");
    const result = await updateLabelAction(null, renameFormData());

    expect(result?.message).toBe("Label updated.");
  });

  it("a rename sends the name and the ids alone", async () => {
    mockUpdateLabel.mockResolvedValueOnce({
      label: {
        eyeCatchImageUpdatedAt: "",
        eyeCatchImageVariants: [],
        id: "018f0e6a-5000-7000-8000-000000000001",
        name: "Renamed label",
        publicId: "SeedLABLAAA1",
      },
      ok: true,
    });

    const { updateLabelAction } = await import("./actions");
    await updateLabelAction(null, renameFormData());

    expect(mockUpdateLabel).toHaveBeenCalledWith(
      {
        id: "018f0e6a-5000-7000-8000-000000000001",
        name: "Renamed label",
        tenantId: TENANT_ID,
      },
      "en"
    );
  });

  // A rename saved from another tab after this one was opened would be undone
  // by an eye-catch save that sent the name it rendered with.
  it("an eye-catch save sends the image and the ids, and not the name", async () => {
    mockSaveLabelEyeCatchImage.mockResolvedValueOnce({
      label: {
        eyeCatchImageUpdatedAt: "2026-09-24T00:00:00Z",
        eyeCatchImageVariants: [variant],
        id: "018f0e6a-5000-7000-8000-000000000001",
        name: "Renamed elsewhere",
        publicId: "SeedLABLAAA1",
      },
      ok: true,
    });

    const { updateLabelEyeCatchAction } = await import("./actions");
    const formData = eyeCatchFormData({ eye_catch_image: imageFile() });
    formData.set("name", "Name as the tab rendered it");
    const result = await updateLabelEyeCatchAction(null, formData);

    expect(result?.message).toBe("Cover image updated.");
    expect(mockSaveLabelEyeCatchImage).toHaveBeenCalledWith(
      {
        id: "018f0e6a-5000-7000-8000-000000000001",
        image: { contentType: "image/png", data: new Uint8Array([1, 2, 3]) },
        publicId: "SeedLABLAAA1",
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateLabel).not.toHaveBeenCalled();
  });

  it("an eye-catch removal sends the ids and no image", async () => {
    mockSaveLabelEyeCatchImage.mockResolvedValueOnce({
      label: {
        eyeCatchImageUpdatedAt: "",
        eyeCatchImageVariants: [],
        id: "018f0e6a-5000-7000-8000-000000000001",
        name: "Monthly Novels",
        publicId: "SeedLABLAAA1",
      },
      ok: true,
    });

    const { updateLabelEyeCatchAction } = await import("./actions");

    const result = await updateLabelEyeCatchAction(
      null,
      eyeCatchFormData({ clear_eye_catch_image: "1" })
    );

    expect(result?.message).toBe("Cover image updated.");
    expect(mockSaveLabelEyeCatchImage).toHaveBeenCalledWith(
      {
        id: "018f0e6a-5000-7000-8000-000000000001",
        image: null,
        publicId: "SeedLABLAAA1",
        tenantId: TENANT_ID,
      },
      "en"
    );
  });

  it("an eye-catch save with neither an image nor the removal is refused without calling the API", async () => {
    const { updateLabelEyeCatchAction } = await import("./actions");
    const result = await updateLabelEyeCatchAction(null, eyeCatchFormData());

    expect(result).toMatchObject({
      message: "Select an image or choose to remove it.",
      ok: false,
    });
    expect(mockSaveLabelEyeCatchImage).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("an eye-catch that came back without generated images reaches every list that shows the label", async () => {
    mockSaveLabelEyeCatchImage.mockResolvedValueOnce({
      label: {
        eyeCatchImageUpdatedAt: "2026-09-24T00:00:00Z",
        eyeCatchImageVariants: [],
        id: "018f0e6a-5000-7000-8000-000000000001",
        name: "Monthly Novels",
        publicId: "SeedLABLAAA1",
      },
      ok: true,
    });

    const { updateLabelEyeCatchAction } = await import("./actions");

    const result = await updateLabelEyeCatchAction(
      null,
      eyeCatchFormData({ eye_catch_image: imageFile() })
    );

    expect(result).toEqual({
      message:
        "The upload was accepted, but generated images could not be confirmed. Please try again.",
      ok: false,
    });
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-labels`
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-labels:SeedLABLAAA1`
    );
  });

  it("an eye-catch that left the saved timestamp where it was reaches every list that shows the label", async () => {
    mockSaveLabelEyeCatchImage.mockResolvedValueOnce({
      label: {
        eyeCatchImageUpdatedAt: "2026-09-23T00:00:00Z",
        eyeCatchImageVariants: [variant],
        id: "018f0e6a-5000-7000-8000-000000000001",
        name: "Monthly Novels",
        publicId: "SeedLABLAAA1",
      },
      ok: true,
    });

    const { updateLabelEyeCatchAction } = await import("./actions");

    const result = await updateLabelEyeCatchAction(
      null,
      eyeCatchFormData({
        current_eye_catch_image_updated_at: "2026-09-23T00:00:00Z",
        eye_catch_image: imageFile(),
      })
    );

    expect(result).toEqual({
      message:
        "The upload has not been applied. Select the image again and try again.",
      ok: false,
    });
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-labels`
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-labels:SeedLABLAAA1`
    );
  });

  it("a name one character over the limit is refused as too long, not as missing", async () => {
    const formData = renameFormData();

    formData.set("name", "n".repeat(256));

    const { updateLabelAction } = await import("./actions");
    const result = await updateLabelAction(null, formData);

    expect(result).toEqual({
      fieldErrors: { name: "Label name must be 255 characters or fewer." },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockUpdateLabel).not.toHaveBeenCalled();
  });

  it("a rejected rename clears no cache", async () => {
    mockUpdateLabel.mockResolvedValueOnce({
      message: "The label could not be updated.",
      ok: false,
    });

    const { updateLabelAction } = await import("./actions");
    const result = await updateLabelAction(null, renameFormData());

    expect(result?.ok).toBe(false);
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

const createFormData = (name: string): FormData => {
  const formData = new FormData();
  formData.set("tenant_id", TENANT_ID);
  formData.set("name", name);

  return formData;
};

describe("createLabelAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("creates the label, clears the list, and opens the label's page", async () => {
    mockCreateLabel.mockResolvedValueOnce({
      label: { publicId: "SeedLABLAAA1" },
      ok: true,
    });

    const { createLabelAction } = await import("./actions");
    await createLabelAction(null, createFormData(" Harbor Press "));

    expect(mockCreateLabel).toHaveBeenCalledWith(
      { name: "Harbor Press", tenantId: TENANT_ID },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-labels`
    );
    expect(mockRedirect).toHaveBeenCalledWith("/labels/SeedLABLAAA1?created=1");
  });

  it("refuses an empty name beside its field before calling the API", async () => {
    const { createLabelAction } = await import("./actions");
    const result = await createLabelAction(null, createFormData("  "));

    expect(result).toEqual({
      fieldErrors: { name: "Label name is required." },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockCreateLabel).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("stays on the form with the API's refusal and clears nothing", async () => {
    mockCreateLabel.mockResolvedValueOnce({
      message: "Could not create the label.",
      ok: false,
    });

    const { createLabelAction } = await import("./actions");

    const result = await createLabelAction(
      null,
      createFormData("Harbor Press")
    );

    expect(result).toEqual({
      message: "Could not create the label.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});

describe("uploadLabelEyeCatchAspectImageAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("replaces one ratio and clears the list and the label's own page", async () => {
    mockUploadLabelEyeCatchAspectImage.mockResolvedValueOnce({
      label: { publicId: "SeedLABLAAA1" },
      ok: true,
    });

    const { uploadLabelEyeCatchAspectImageAction } = await import("./actions");

    const result = await uploadLabelEyeCatchAspectImageAction(
      null,
      eyeCatchFormData({ aspect_image: imageFile(), variant_type: "square" })
    );

    expect(result).toEqual({
      message: "The image for this ratio was replaced.",
      ok: true,
    });
    expect(mockUploadLabelEyeCatchAspectImage).toHaveBeenCalledWith(
      {
        id: "018f0e6a-5000-7000-8000-000000000001",
        imageContentType: "image/png",
        imageData: new Uint8Array([1, 2, 3]),
        tenantId: TENANT_ID,
        variantType: "square",
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-labels`
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-labels:SeedLABLAAA1`
    );
  });

  it("refuses a form that does not say which label before calling the API", async () => {
    const { uploadLabelEyeCatchAspectImageAction } = await import("./actions");

    const result = await uploadLabelEyeCatchAspectImageAction(
      null,
      eyeCatchFormData({
        aspect_image: imageFile(),
        label_id: "",
        variant_type: "square",
      })
    );

    expect(result).toEqual({
      message: "The label ID to update is missing.",
      ok: false,
    });
    expect(mockUploadLabelEyeCatchAspectImage).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("passes on the API's refusal and clears nothing", async () => {
    mockUploadLabelEyeCatchAspectImage.mockResolvedValueOnce({
      message: "Register a cover image first.",
      ok: false,
    });

    const { uploadLabelEyeCatchAspectImageAction } = await import("./actions");

    const result = await uploadLabelEyeCatchAspectImageAction(
      null,
      eyeCatchFormData({ aspect_image: imageFile(), variant_type: "square" })
    );

    expect(result).toEqual({
      message: "Register a cover image first.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("deleteLabelAction", () => {
  const LABEL_ID = "018f0e6a-5000-7000-8000-000000000001";

  const deleteLabelForm = (nameConfirmation: string): FormData => {
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("label_id", LABEL_ID);
    formData.set("label_public_id", "SeedLABLAAA1");
    formData.set("name_confirmation", nameConfirmation);

    return formData;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
    mockGetLabelForTenant.mockResolvedValue({
      label: { id: LABEL_ID, name: "Harbor Press", publicId: "SeedLABLAAA1" },
      ok: true,
    });
  });

  it("refuses a name that is not the label's without calling the API", async () => {
    const { deleteLabelAction } = await import("./actions");

    const result = await deleteLabelAction(
      null,
      deleteLabelForm("Harbor Press ")
    );

    expect(mockVerifyAdminSession).toHaveBeenCalledWith(TENANT_ID);
    expect(result).toEqual({
      message: "The name entered is not this label's name.",
      ok: false,
    });
    expect(mockDeleteLabel).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("refuses a label the URL does not name", async () => {
    mockGetLabelForTenant.mockResolvedValueOnce({
      label: {
        id: "018f0e6a-5000-7000-8000-000000000002",
        name: "Harbor Press",
        publicId: "SeedLABLAAA1",
      },
      ok: true,
    });

    const { deleteLabelAction } = await import("./actions");

    const result = await deleteLabelAction(
      null,
      deleteLabelForm("Harbor Press")
    );

    expect(result).toEqual({
      message: "The label ID to update is missing.",
      ok: false,
    });
    expect(mockDeleteLabel).not.toHaveBeenCalled();
  });

  it("says a label deleted already is gone", async () => {
    mockGetLabelForTenant.mockResolvedValueOnce({ notFound: true, ok: false });

    const { deleteLabelAction } = await import("./actions");

    const result = await deleteLabelAction(
      null,
      deleteLabelForm("Harbor Press")
    );

    expect(result).toEqual({
      message:
        "This label has already been deleted. Go back to the label list.",
      ok: false,
    });
    expect(mockDeleteLabel).not.toHaveBeenCalled();
  });

  it("keeps a refusal and the screen it points to in the dialog", async () => {
    mockDeleteLabel.mockResolvedValueOnce({
      message: "This label cannot be deleted while a series is filed under it.",
      ok: false,
      reference: "series",
    });

    const { deleteLabelAction } = await import("./actions");

    const result = await deleteLabelAction(
      null,
      deleteLabelForm("Harbor Press")
    );

    expect(result).toEqual({
      message: "This label cannot be deleted while a series is filed under it.",
      ok: false,
      reference: "series",
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("deletes the label and names it to the label list", async () => {
    mockDeleteLabel.mockResolvedValueOnce({ ok: true });

    const { deleteLabelAction } = await import("./actions");
    await deleteLabelAction(null, deleteLabelForm("Harbor Press"));

    expect(mockDeleteLabel).toHaveBeenCalledWith(
      { id: LABEL_ID, tenantId: TENANT_ID },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-labels`
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-labels:SeedLABLAAA1`
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:promotion-codes`
    );
    expect(mockRedirect).toHaveBeenCalledWith("/labels?deleted=1");
  });

  it("reads and deletes nothing for an operator the tenant turns away", async () => {
    const loginRedirect = new Error("NEXT_REDIRECT");
    mockVerifyAdminSession.mockRejectedValueOnce(loginRedirect);

    const { deleteLabelAction } = await import("./actions");

    await expect(
      deleteLabelAction(null, deleteLabelForm("Harbor Press"))
    ).rejects.toBe(loginRedirect);

    expect(mockVerifyAdminSession).toHaveBeenCalledWith(TENANT_ID);
    expect(mockGetLabelForTenant).not.toHaveBeenCalled();
    expect(mockDeleteLabel).not.toHaveBeenCalled();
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

describe("the label eye-catch upload", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  const uploads = [
    {
      name: "createLabelAction",
      api: mockCreateLabel,
      refused: besideTheImage,
      run: async (actions: typeof import("./actions"), file: File) =>
        await actions.createLabelAction(
          null,
          eyeCatchFormData({ eye_catch_image: file, name: "Label" })
        ),
    },
    {
      name: "updateLabelEyeCatchAction",
      api: mockSaveLabelEyeCatchImage,
      refused: inTheMessage,
      run: async (actions: typeof import("./actions"), file: File) =>
        await actions.updateLabelEyeCatchAction(
          null,
          eyeCatchFormData({ eye_catch_image: file })
        ),
    },
    {
      name: "uploadLabelEyeCatchAspectImageAction",
      api: mockUploadLabelEyeCatchAspectImage,
      refused: inTheMessage,
      run: async (actions: typeof import("./actions"), file: File) =>
        await actions.uploadLabelEyeCatchAspectImageAction(
          null,
          eyeCatchFormData({ aspect_image: file, variant_type: "square" })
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
  expect(mockCreateLabel).not.toHaveBeenCalled();
  expect(mockUpdateLabel).not.toHaveBeenCalled();
  expect(mockDeleteLabel).not.toHaveBeenCalled();
  expect(mockUploadLabelEyeCatchAspectImage).not.toHaveBeenCalled();
  expect(mockUpdateTag).not.toHaveBeenCalled();
};

describe("a write the request may not make", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
    mockGetLabelForTenant.mockResolvedValue({
      label: {
        id: "018f0e6a-5000-7000-8000-000000000001",
        name: "Harbor Press",
        publicId: "SeedLABLAAA1",
      },
      ok: true,
    });
  });

  const writes = [
    [
      "createLabelAction",
      async (actions: typeof import("./actions")) => {
        const formData = new FormData();

        formData.set("tenant_id", TENANT_ID);
        formData.set("name", "Harbor Press");

        return await actions.createLabelAction(null, formData);
      },
    ],
    [
      "updateLabelAction",
      async (actions: typeof import("./actions")) =>
        await actions.updateLabelAction(null, renameFormData()),
    ],
    [
      "updateLabelEyeCatchAction",
      async (actions: typeof import("./actions")) =>
        await actions.updateLabelEyeCatchAction(
          null,
          eyeCatchFormData({ eye_catch_image: imageFile() })
        ),
    ],
    [
      "deleteLabelAction",
      async (actions: typeof import("./actions")) => {
        const formData = renameFormData();

        formData.set("label_public_id", "SeedLABLAAA1");
        formData.set("name_confirmation", "Harbor Press");

        return await actions.deleteLabelAction(null, formData);
      },
    ],
    [
      "uploadLabelEyeCatchAspectImageAction",
      async (actions: typeof import("./actions")) => {
        const formData = renameFormData();

        formData.set("variant_type", "square");
        formData.set(
          "aspect_image",
          new File([new Uint8Array([1, 2, 3])], "cover.png", {
            type: "image/png",
          })
        );

        return await actions.uploadLabelEyeCatchAspectImageAction(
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
