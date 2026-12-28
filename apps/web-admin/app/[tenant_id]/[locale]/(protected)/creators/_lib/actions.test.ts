import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type * as AuthSessionModule from "#lib/auth-session";
import {
  endSessionOnce,
  expectSignInRedirect,
} from "#lib/auth-session.testing";

const TENANT_ID = "0194f3c0-0000-7000-8000-000000000001";

const {
  mockAssertSameOrigin,
  mockCreateCreator,
  mockDeleteCreator,
  mockGetAccessToken,
  mockGetCreator,
  mockLinkCreatorAccount,
  mockRedirect,
  mockUnlinkCreatorAccount,
  mockUpdateCreator,
  mockUpdateTag,
  mockVerifyAdminSession,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockCreateCreator: vi.fn(),
  mockDeleteCreator: vi.fn(),
  mockGetAccessToken: vi.fn(() => Promise.resolve("session-token")),
  mockGetCreator: vi.fn(),
  mockLinkCreatorAccount: vi.fn(),
  mockRedirect: vi.fn(),
  mockUnlinkCreatorAccount: vi.fn(),
  mockUpdateCreator: vi.fn(),
  mockUpdateTag: vi.fn(),
  mockVerifyAdminSession: vi.fn(),
}));

vi.mock("next/headers", async () => {
  const { requestWithoutSession } = await import("#lib/auth-session.testing");

  return requestWithoutSession;
});

vi.mock("next/cache", () => ({ updateTag: mockUpdateTag }));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

vi.mock("#lib/locale", () => ({
  getAdminLocale: () => Promise.resolve("en"),
}));

vi.mock("#lib/session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("#lib/auth-session", async (importOriginal) => ({
  ...(await importOriginal<typeof AuthSessionModule>()),
  verifyAdminSession: mockVerifyAdminSession,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/creator", () => ({
  createCreator: mockCreateCreator,
  deleteCreator: mockDeleteCreator,
  getCreator: mockGetCreator,
  linkCreatorAccount: mockLinkCreatorAccount,
  unlinkCreatorAccount: mockUnlinkCreatorAccount,
  updateCreator: mockUpdateCreator,
  creatorCacheTag: (tenantId: string, publicId: string) =>
    `tenant:${tenantId}:console-creators:${publicId}`,
  creatorsCacheTag: (tenantId: string) => `tenant:${tenantId}:console-creators`,
}));

const creatorId = "018f0e6a-2000-7000-8000-000000000001";
const readerId = "018f0e6a-5000-7000-8000-000000000001";

const readerOne = {
  createdAt: "2026-01-01T00:00:00Z",
  email: "one@example.com",
  id: readerId,
  linkedAt: "2026-09-01T00:00:00Z",
  name: "Reader One",
  publicId: "SeedMMBRAAA1",
  status: "active",
};

const formData = (fields: Record<string, string | File>): FormData => {
  const data = new FormData();
  data.set("tenant_id", TENANT_ID);
  data.set("creator_id", creatorId);
  data.set("creator_public_id", "SeedAUTHAAA1");

  for (const [name, value] of Object.entries(fields)) {
    data.set(name, value);
  }

  return data;
};

// Evaluating the Actions' module graph for the first time takes far longer than
// any test's own work, so it is paid here rather than inside one test's timeout.
beforeAll(async () => {
  await import("./actions");
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("createCreatorAction", () => {
  it("creates the author, clears the list, and opens the author's page", async () => {
    mockCreateCreator.mockResolvedValueOnce({
      creator: { publicId: "SeedAUTHAAA1" },
      ok: true,
    });
    const { createCreatorAction } = await import("./actions");

    await createCreatorAction(
      null,
      formData({ name: " Mina Sato ", profile_text: "Draws the sea." })
    );

    expect(mockCreateCreator).toHaveBeenCalledWith(
      {
        name: "Mina Sato",
        profileText: "Draws the sea.",
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-creators`
    );
    expect(mockRedirect).toHaveBeenCalledWith(
      "/creators/SeedAUTHAAA1?created=1"
    );
  });

  it("stays on the form with the API's refusal and clears nothing", async () => {
    mockCreateCreator.mockResolvedValueOnce({
      message: "Could not create the author.",
      ok: false,
    });
    const { createCreatorAction } = await import("./actions");

    const result = await createCreatorAction(
      null,
      formData({ name: "Mina Sato" })
    );

    expect(result).toEqual({
      message: "Could not create the author.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("refuses a name one character over the limit as too long, not as missing", async () => {
    const { createCreatorAction } = await import("./actions");

    const result = await createCreatorAction(
      null,
      formData({ name: "n".repeat(256) })
    );

    expect(result).toEqual({
      fieldErrors: { name: "Name must be 255 characters or fewer." },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockCreateCreator).not.toHaveBeenCalled();
  });
});

describe("updateCreatorAction", () => {
  it("saves the author and clears the list and the author's own page", async () => {
    mockUpdateCreator.mockResolvedValueOnce({
      creator: { publicId: "SeedAUTHAAA1" },
      ok: true,
    });
    const { updateCreatorAction } = await import("./actions");

    const result = await updateCreatorAction(
      null,
      formData({
        clear_icon_image: "1",
        name: " Mina Sato ",
        profile_text: "Draws the sea.",
      })
    );

    expect(result).toEqual({ message: "Author updated.", ok: true });
    expect(mockUpdateCreator).toHaveBeenCalledWith(
      {
        clearIconImage: true,
        id: creatorId,
        name: "Mina Sato",
        profileText: "Draws the sea.",
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-creators`
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-creators:SeedAUTHAAA1`
    );
  });

  it("refuses an empty name beside its field before calling the API", async () => {
    const { updateCreatorAction } = await import("./actions");

    const result = await updateCreatorAction(null, formData({ name: "  " }));

    expect(result).toEqual({
      fieldErrors: { name: "Name is required." },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockUpdateCreator).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("passes on the API's refusal and clears nothing", async () => {
    mockUpdateCreator.mockResolvedValueOnce({
      message: "Could not save the author.",
      ok: false,
    });
    const { updateCreatorAction } = await import("./actions");

    const result = await updateCreatorAction(
      null,
      formData({ name: "Mina Sato" })
    );

    expect(result).toEqual({
      message: "Could not save the author.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("linkCreatorAccountAction", () => {
  it("links the chosen reader and names them in the answer", async () => {
    mockLinkCreatorAccount.mockResolvedValueOnce({
      accounts: [readerOne],
      ok: true,
    });
    const { linkCreatorAccountAction } = await import("./actions");

    const result = await linkCreatorAccountAction(
      null,
      formData({ reader_id: readerId })
    );

    expect(result).toEqual({ message: "Linked Reader One.", ok: true });
    expect(mockAssertSameOrigin).toHaveBeenCalled();
    expect(mockLinkCreatorAccount).toHaveBeenCalledWith(
      { creatorId, readerId, tenantId: TENANT_ID },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-creators:SeedAUTHAAA1`
    );
  });

  it("asks for a reader before anything is sent", async () => {
    const { linkCreatorAccountAction } = await import("./actions");

    const result = await linkCreatorAccountAction(
      null,
      formData({ reader_id: "" })
    );

    expect(result).toEqual({
      message: "Select a reader account.",
      ok: false,
    });
    expect(mockLinkCreatorAccount).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("passes on what the API refused and clears nothing", async () => {
    mockLinkCreatorAccount.mockResolvedValueOnce({
      message:
        "Only an active reader who has confirmed their email address can be linked.",
      ok: false,
    });
    const { linkCreatorAccountAction } = await import("./actions");

    const result = await linkCreatorAccountAction(
      null,
      formData({ reader_id: readerId })
    );

    expect(result).toEqual({
      message:
        "Only an active reader who has confirmed their email address can be linked.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("unlinkCreatorAccountAction", () => {
  it("unlinks the reader and clears the creator's page", async () => {
    mockUnlinkCreatorAccount.mockResolvedValueOnce({ accounts: [], ok: true });
    const { unlinkCreatorAccountAction } = await import("./actions");

    const result = await unlinkCreatorAccountAction(
      null,
      formData({ reader_id: readerId })
    );

    expect(result).toEqual({ message: "Account unlinked.", ok: true });
    expect(mockAssertSameOrigin).toHaveBeenCalled();
    expect(mockUnlinkCreatorAccount).toHaveBeenCalledWith(
      { creatorId, readerId, tenantId: TENANT_ID },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-creators:SeedAUTHAAA1`
    );
  });

  it("refuses a reader ID that is not one", async () => {
    const { unlinkCreatorAccountAction } = await import("./actions");

    const result = await unlinkCreatorAccountAction(
      null,
      formData({ reader_id: "SeedMMBRAAA1" })
    );

    expect(result).toEqual({
      message: "Select a reader account.",
      ok: false,
    });
    expect(mockUnlinkCreatorAccount).not.toHaveBeenCalled();
  });
});

const deleteForm = (nameConfirmation: string): FormData =>
  formData({ name_confirmation: nameConfirmation });

describe("deleteCreatorAction", () => {
  beforeEach(() => {
    mockGetCreator.mockResolvedValue({
      accounts: [],
      creator: { id: creatorId, name: "Mina Sato", publicId: "SeedAUTHAAA1" },
      ok: true,
    });
  });

  it("refuses a name that is not the author's without calling the API", async () => {
    const { deleteCreatorAction } = await import("./actions");

    const result = await deleteCreatorAction(null, deleteForm("Mina Sato "));

    expect(mockVerifyAdminSession).toHaveBeenCalledWith(TENANT_ID);
    expect(result).toEqual({
      message: "The name entered is not this author's name.",
      ok: false,
    });
    expect(mockDeleteCreator).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("refuses an author the URL does not name", async () => {
    mockGetCreator.mockResolvedValueOnce({
      accounts: [],
      creator: {
        id: "018f0e6a-2000-7000-8000-000000000002",
        name: "Mina Sato",
        publicId: "SeedAUTHAAA1",
      },
      ok: true,
    });
    const { deleteCreatorAction } = await import("./actions");

    const result = await deleteCreatorAction(null, deleteForm("Mina Sato"));

    expect(result).toEqual({
      message: "The author ID to update is missing.",
      ok: false,
    });
    expect(mockDeleteCreator).not.toHaveBeenCalled();
  });

  it("says an author deleted already is gone", async () => {
    mockGetCreator.mockResolvedValueOnce({ notFound: true, ok: false });
    const { deleteCreatorAction } = await import("./actions");

    const result = await deleteCreatorAction(null, deleteForm("Mina Sato"));

    expect(result).toEqual({
      message:
        "This author has already been deleted. Go back to the author list.",
      ok: false,
    });
    expect(mockDeleteCreator).not.toHaveBeenCalled();
  });

  it("keeps a refusal and the screen it points to in the dialog", async () => {
    const refusal = {
      message:
        "This author cannot be deleted while a series or an episode credits them.",
      ok: false,
      reference: "credits",
    };

    mockDeleteCreator.mockResolvedValueOnce(refusal);
    const { deleteCreatorAction } = await import("./actions");

    const result = await deleteCreatorAction(null, deleteForm("Mina Sato"));

    expect(result).toEqual(refusal);
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("deletes the author and names them to the author list", async () => {
    mockDeleteCreator.mockResolvedValueOnce({ ok: true });
    const { deleteCreatorAction } = await import("./actions");

    await deleteCreatorAction(null, deleteForm("Mina Sato"));

    expect(mockDeleteCreator).toHaveBeenCalledWith(
      { id: creatorId, tenantId: TENANT_ID },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-creators`
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:console-creators:SeedAUTHAAA1`
    );
    expect(mockRedirect).toHaveBeenCalledWith("/creators?deleted=1");
  });

  it("reads and deletes nothing for an operator the tenant turns away", async () => {
    const loginRedirect = new Error("NEXT_REDIRECT");
    mockVerifyAdminSession.mockRejectedValueOnce(loginRedirect);
    const { deleteCreatorAction } = await import("./actions");

    await expect(
      deleteCreatorAction(null, deleteForm("Mina Sato"))
    ).rejects.toBe(loginRedirect);

    expect(mockVerifyAdminSession).toHaveBeenCalledWith(TENANT_ID);
    expect(mockGetCreator).not.toHaveBeenCalled();
    expect(mockDeleteCreator).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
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

const svgFile = () =>
  new File(["<svg></svg>"], "icon.svg", { type: "image/svg+xml" });

describe("the author icon upload", () => {
  const uploads = [
    [
      "createCreatorAction",
      (actions: typeof import("./actions")) => actions.createCreatorAction,
      mockCreateCreator,
    ],
    [
      "updateCreatorAction",
      (actions: typeof import("./actions")) => actions.updateCreatorAction,
      mockUpdateCreator,
    ],
  ] as const;

  it.each(uploads)(
    "%s refuses an image over 10MB without reading it or calling the API",
    async (_name, pick, api) => {
      const file = oversizedPngFile();
      const arrayBuffer = vi.spyOn(file, "arrayBuffer");
      const action = pick(await import("./actions"));

      const result = await action(
        null,
        formData({ icon_image: file, name: "Mina Sato" })
      );

      expect(result).toMatchObject({
        fieldErrors: { icon_image: "The image must be 10MB or smaller." },
        message: "Please check the information you entered.",
        ok: false,
      });
      expect(arrayBuffer).not.toHaveBeenCalled();
      expect(api).not.toHaveBeenCalled();
    }
  );

  it.each(uploads)(
    "%s refuses a format other than JPEG, PNG, or WebP without calling the API",
    async (_name, pick, api) => {
      const action = pick(await import("./actions"));

      const result = await action(
        null,
        formData({ icon_image: svgFile(), name: "Mina Sato" })
      );

      expect(result).toMatchObject({
        fieldErrors: { icon_image: "Select a JPEG, PNG, or WebP image." },
        message: "Please check the information you entered.",
        ok: false,
      });
      expect(api).not.toHaveBeenCalled();
    }
  );

  it.each(uploads)(
    "%s reads the image only once the session is confirmed",
    async (_name, pick, api) => {
      api.mockResolvedValueOnce({ message: "Refused.", ok: false });
      const file = pngFile();
      const arrayBuffer = vi.spyOn(file, "arrayBuffer");
      const action = pick(await import("./actions"));

      await action(null, formData({ icon_image: file, name: "Mina Sato" }));

      expect(arrayBuffer).toHaveBeenCalledOnce();
      expect(arrayBuffer.mock.invocationCallOrder[0]).toBeGreaterThan(
        mockGetAccessToken.mock.invocationCallOrder[0] ?? Infinity
      );
    }
  );
});

const expectNothingSent = () => {
  expect(mockCreateCreator).not.toHaveBeenCalled();
  expect(mockUpdateCreator).not.toHaveBeenCalled();
  expect(mockDeleteCreator).not.toHaveBeenCalled();
  expect(mockLinkCreatorAccount).not.toHaveBeenCalled();
  expect(mockUnlinkCreatorAccount).not.toHaveBeenCalled();
  expect(mockUpdateTag).not.toHaveBeenCalled();
};

describe("a write the request may not make", () => {
  const writes = [
    [
      "createCreatorAction",
      async (actions: typeof import("./actions")) =>
        await actions.createCreatorAction(
          null,
          formData({ name: "Mina Sato" })
        ),
    ],
    [
      "updateCreatorAction",
      async (actions: typeof import("./actions")) =>
        await actions.updateCreatorAction(
          null,
          formData({ name: "Mina Sato" })
        ),
    ],
    [
      "deleteCreatorAction",
      async (actions: typeof import("./actions")) =>
        await actions.deleteCreatorAction(null, deleteForm("Mina Sato")),
    ],
    [
      "linkCreatorAccountAction",
      async (actions: typeof import("./actions")) =>
        await actions.linkCreatorAccountAction(
          null,
          formData({ reader_id: readerId })
        ),
    ],
    [
      "unlinkCreatorAccountAction",
      async (actions: typeof import("./actions")) =>
        await actions.unlinkCreatorAccountAction(
          null,
          formData({ reader_id: readerId })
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
