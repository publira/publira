import {
  Code,
  ConnectError,
  ErrorInfoSchema,
} from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";

import type * as ReaderModule from "./reader";

const {
  mockDeleteReader,
  mockGetAccessToken,
  mockGetReader,
  mockListReaders,
  mockRemoveReaderIcon,
  mockResetReaderMfa,
  mockSetReaderBirthDate,
  mockSuspendReader,
  mockUnsuspendReader,
} = vi.hoisted(() => ({
  mockDeleteReader: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockGetReader: vi.fn(),
  mockListReaders: vi.fn(),
  mockRemoveReaderIcon: vi.fn(),
  mockResetReaderMfa: vi.fn(),
  mockSetReaderBirthDate: vi.fn(),
  mockSuspendReader: vi.fn(),
  mockUnsuspendReader: vi.fn(),
}));

vi.mock("./session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("./api-client", () => ({
  apiClient: {
    users: {
      deleteReader: mockDeleteReader,
      getReader: mockGetReader,
      listReaders: mockListReaders,
      removeReaderIcon: mockRemoveReaderIcon,
      resetReaderMfa: mockResetReaderMfa,
      setReaderBirthDate: mockSetReaderBirthDate,
      suspendReader: mockSuspendReader,
      unsuspendReader: mockUnsuspendReader,
    },
  },
  withSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
}));

// The RPCs that ask for a re-authentication carry the session alone here: the
// step-up token beside it is read from a cookie these tests do not set.
vi.mock("./step-up", () => ({
  stepUpCallOptions: (sessionId: string) =>
    Promise.resolve({ headers: { Authorization: `Bearer ${sessionId}` } }),
}));

const READER_ID = "01920000-0000-7000-8000-000000000001";

const reasonError = (code: Code, reason: string) =>
  new ConnectError("refused", code, undefined, [
    { desc: ErrorInfoSchema, value: { domain: "publira", reason } },
  ]);

const adminReader = {
  birthDate: "1990-04-02",
  createdAt: "2026-06-01T00:00:00Z",
  email: "reader@example.com",
  emailVerifiedAt: "2026-06-01T00:05:00Z",
  id: READER_ID,
  mfaEnabled: true,
  name: "Reader One",
  publicId: "READER00001",
  role: "",
  status: "suspended",
};

describe("reader lib", () => {
  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("passes the search, the state, and the cursor through and maps one page", async () => {
    mockListReaders.mockResolvedValue({
      nextToken: "next-token",
      previousToken: "previous-token",
      readers: [adminReader],
    });

    const { listReaders } = await import("./reader");

    const result = await listReaders("TENANT001", "en", {
      limit: 20,
      query: " reader@example.com ",
      readerIds: ["018f0f90-0001-7000-8000-00000000a0a1"],
      status: "suspended",
      token: "current-token",
    });

    expect(mockListReaders).toHaveBeenCalledWith(
      {
        limit: 20,
        query: "reader@example.com",
        readerIds: ["018f0f90-0001-7000-8000-00000000a0a1"],
        status: "suspended",
        tenant: { tenantId: "TENANT001" },
        token: "current-token",
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toEqual({
      nextToken: "next-token",
      ok: true,
      previousToken: "previous-token",
      readers: [
        {
          createdAt: "2026-06-01T00:00:00Z",
          email: "reader@example.com",
          icon: null,
          id: READER_ID,
          name: "Reader One",
          publicId: "READER00001",
          role: "",
          status: "suspended",
        },
      ],
    });
  });

  it("carries the icon an account shows, the first of its variants", async () => {
    mockListReaders.mockResolvedValue({
      readers: [
        {
          ...adminReader,
          iconImageVariants: [
            {
              height: 512,
              label: "original",
              url: "/images/users/READER00001/icon.png",
              width: 512,
            },
          ],
        },
      ],
    });

    const { listReaders } = await import("./reader");
    const result = await listReaders("TENANT001", "en");

    expect(result.readers[0]?.icon).toEqual({
      height: 512,
      url: "/images/users/READER00001/icon.png",
      width: 512,
    });
  });

  it("carries the console role a staff account holds", async () => {
    mockListReaders.mockResolvedValue({
      readers: [{ ...adminReader, role: "tenant_admin" }],
    });

    const { listReaders } = await import("./reader");
    const result = await listReaders("TENANT001", "en");

    expect(result.readers[0]?.role).toBe("tenant_admin");
  });

  it("reads a tenant with no readers as an empty page rather than a failure", async () => {
    mockListReaders.mockResolvedValue({});

    const { listReaders } = await import("./reader");

    expect(await listReaders("TENANT001", "en")).toEqual({
      nextToken: "",
      ok: true,
      previousToken: "",
      readers: [],
    });
  });

  it("never presents an account in a state this build does not know as active", async () => {
    mockListReaders.mockResolvedValue({
      readers: [{ ...adminReader, status: "banned" }],
    });

    const { listReaders } = await import("./reader");
    const result = await listReaders("TENANT001", "en");

    expect(result.readers[0]?.status).toBe("inactive");
  });

  it("asks for sign-in without calling the API when there is no session", async () => {
    mockGetAccessToken.mockResolvedValue("");

    const { listReaders } = await import("./reader");
    const result = await listReaders("TENANT001", "en");

    expect(mockListReaders).not.toHaveBeenCalled();
    expect(result.ok === false && result.requiresSignIn).toBe(true);
  });

  it("reports a rejected session as a value so the page can raise the redirect", async () => {
    mockListReaders.mockRejectedValue(
      new ConnectError("no session", Code.Unauthenticated)
    );

    const { listReaders } = await import("./reader");
    const result = await listReaders("TENANT001", "en");

    expect(result.ok).toBe(false);
    expect(result.ok === false && result.requiresSignIn).toBe(true);
  });

  it("reports a refused list as a message, not as a sign-in", async () => {
    mockListReaders.mockRejectedValue(
      new ConnectError("forbidden", Code.PermissionDenied)
    );

    const { listReaders } = await import("./reader");
    const result = await listReaders("TENANT001", "en");

    expect(result.ok).toBe(false);
    expect(result.ok === false && result.requiresSignIn).toBe(false);
    expect(result.ok === false && result.message).not.toBe("");
    expect(result.readers).toEqual([]);
  });

  it("reads one reader's account with the fields only the detail page shows", async () => {
    mockGetReader.mockResolvedValue({ reader: adminReader });

    const { getReader } = await import("./reader");
    const result = await getReader("TENANT001", "en", "READER00001");

    expect(mockGetReader).toHaveBeenCalledWith(
      { publicId: "READER00001", tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toEqual({
      ok: true,
      reader: {
        birthDate: "1990-04-02",
        createdAt: "2026-06-01T00:00:00Z",
        email: "reader@example.com",
        emailVerifiedAt: "2026-06-01T00:05:00Z",
        icon: null,
        id: READER_ID,
        mfaEnabled: true,
        name: "Reader One",
        publicId: "READER00001",
        role: "",
        status: "suspended",
      },
    });
  });

  it.each([Code.NotFound, Code.PermissionDenied])(
    "reads a reader the API will not show (%s) as not found",
    async (code) => {
      mockGetReader.mockRejectedValue(new ConnectError("missing", code));

      const { getReader } = await import("./reader");

      expect(await getReader("TENANT001", "en", "OTHER000001")).toEqual({
        notFound: true,
        ok: false,
      });
    }
  );

  it("reports a failed read as a message, not as a missing reader", async () => {
    mockGetReader.mockRejectedValue(
      new ConnectError("unavailable", Code.Unavailable)
    );

    const { getReader } = await import("./reader");
    const result = await getReader("TENANT001", "en", "READER00001");

    expect(result).toEqual({
      message: expect.stringMatching(/./u),
      ok: false,
      requiresSignIn: false,
    });
  });

  it("asks for sign-in without reading the reader when there is no session", async () => {
    mockGetAccessToken.mockResolvedValue("");

    const { getReader } = await import("./reader");
    const result = await getReader("TENANT001", "en", "READER00001");

    expect(mockGetReader).not.toHaveBeenCalled();
    expect(result).toEqual({
      message: expect.stringMatching(/./u),
      ok: false,
      requiresSignIn: true,
    });
  });

  it.each([
    ["suspend", mockSuspendReader],
    ["unsuspend", mockUnsuspendReader],
    ["delete", mockDeleteReader],
  ] as const)("calls the RPC that %s names", async (action, rpc) => {
    rpc.mockResolvedValue({});

    const { moderateReader } = await import("./reader");

    const result = await moderateReader(
      { action, readerId: READER_ID, tenantId: "TENANT001" },
      "en"
    );

    expect(rpc).toHaveBeenCalledWith(
      { readerId: READER_ID, tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toEqual({ ok: true });
  });

  it("reports a refused action as a message", async () => {
    mockSuspendReader.mockRejectedValue(
      new ConnectError("missing", Code.NotFound)
    );

    const { moderateReader } = await import("./reader");

    const result = await moderateReader(
      { action: "suspend", readerId: READER_ID, tenantId: "TENANT001" },
      "en"
    );

    expect(result).toEqual({ message: expect.stringMatching(/./u), ok: false });
  });

  it.each([
    [
      "OWN_ACCOUNT",
      "This is the account you are signed in with, so it cannot be suspended or deleted here.",
    ],
    [
      "LAST_TENANT_ADMIN",
      "This account is the tenant's last active tenant admin. Make someone else a tenant admin before suspending or deleting it.",
    ],
  ])(
    "words a refusal for %s as the guard behind it",
    async (reason, message) => {
      mockDeleteReader.mockRejectedValue(
        reasonError(Code.FailedPrecondition, reason)
      );

      const { moderateReader } = await import("./reader");

      const result = await moderateReader(
        { action: "delete", readerId: READER_ID, tenantId: "TENANT001" },
        "en"
      );

      expect(result).toEqual({ message, ok: false });
    }
  );

  it("keeps the operation's own wording for another failed precondition", async () => {
    mockSuspendReader.mockRejectedValue(
      new ConnectError("refused", Code.FailedPrecondition)
    );

    const { moderateReader } = await import("./reader");

    const result = await moderateReader(
      { action: "suspend", readerId: READER_ID, tenantId: "TENANT001" },
      "en"
    );

    expect(result).toEqual({
      message: "Could not suspend the reader. Please try again later.",
      ok: false,
    });
  });

  it("rethrows a rejected session so the Action can send staff to sign in", async () => {
    mockDeleteReader.mockRejectedValue(
      new ConnectError("no session", Code.Unauthenticated)
    );

    const { moderateReader } = await import("./reader");

    await expect(
      moderateReader(
        { action: "delete", readerId: READER_ID, tenantId: "TENANT001" },
        "en"
      )
    ).rejects.toThrow();
  });

  it("does not call the API when there is no session", async () => {
    mockGetAccessToken.mockResolvedValue("");

    const { moderateReader } = await import("./reader");

    const result = await moderateReader(
      { action: "delete", readerId: READER_ID, tenantId: "TENANT001" },
      "en"
    );

    expect(mockDeleteReader).not.toHaveBeenCalled();
    expect(result).toEqual({ message: expect.stringMatching(/./u), ok: false });
  });

  it.each(["1995-03-04", ""])(
    "sends the birth date %j as staff entered it",
    async (birthDate) => {
      mockSetReaderBirthDate.mockResolvedValue({});

      const { setReaderBirthDate } = await import("./reader");

      const result = await setReaderBirthDate(
        { birthDate, readerId: READER_ID, tenantId: "TENANT001" },
        "en"
      );

      expect(mockSetReaderBirthDate).toHaveBeenCalledWith(
        {
          birthDate,
          readerId: READER_ID,
          tenant: { tenantId: "TENANT001" },
        },
        { headers: { Authorization: "Bearer session-token" } }
      );
      expect(result).toEqual({ ok: true });
    }
  );

  it("words a refused date as a problem with the date", async () => {
    mockSetReaderBirthDate.mockRejectedValue(
      new ConnectError("invalid", Code.InvalidArgument)
    );

    const { setReaderBirthDate } = await import("./reader");

    const result = await setReaderBirthDate(
      {
        birthDate: "2999-01-01",
        readerId: READER_ID,
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(result).toEqual({
      message: "Enter the birth date as a past calendar date.",
      ok: false,
    });
  });

  it("rethrows a rejected session when setting a birth date", async () => {
    mockSetReaderBirthDate.mockRejectedValue(
      new ConnectError("no session", Code.Unauthenticated)
    );

    const { setReaderBirthDate } = await import("./reader");

    await expect(
      setReaderBirthDate(
        { birthDate: "", readerId: READER_ID, tenantId: "TENANT001" },
        "en"
      )
    ).rejects.toThrow();
  });

  it("removes a reader's icon", async () => {
    mockRemoveReaderIcon.mockResolvedValue({});

    const { removeReaderIcon } = await import("./reader");

    const result = await removeReaderIcon(
      { readerId: READER_ID, tenantId: "TENANT001" },
      "en"
    );

    expect(mockRemoveReaderIcon).toHaveBeenCalledWith(
      { readerId: READER_ID, tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toEqual({ ok: true });
  });

  it("reports a refused icon removal as a message", async () => {
    mockRemoveReaderIcon.mockRejectedValue(
      new ConnectError("unavailable", Code.Unavailable)
    );

    const { removeReaderIcon } = await import("./reader");

    const result = await removeReaderIcon(
      { readerId: READER_ID, tenantId: "TENANT001" },
      "en"
    );

    expect(result.ok).toBe(false);
  });

  it("rethrows a rejected session when removing an icon", async () => {
    mockRemoveReaderIcon.mockRejectedValue(
      new ConnectError("no session", Code.Unauthenticated)
    );

    const { removeReaderIcon } = await import("./reader");

    await expect(
      removeReaderIcon({ readerId: READER_ID, tenantId: "TENANT001" }, "en")
    ).rejects.toThrow();
  });

  it("does not remove an icon without a session", async () => {
    mockGetAccessToken.mockResolvedValue("");

    const { removeReaderIcon } = await import("./reader");

    const result = await removeReaderIcon(
      { readerId: READER_ID, tenantId: "TENANT001" },
      "en"
    );

    expect(result.ok).toBe(false);
    expect(mockRemoveReaderIcon).not.toHaveBeenCalled();
  });

  it("removes a reader's multi-factor authentication", async () => {
    mockResetReaderMfa.mockResolvedValue({});

    const { resetReaderMfa } = await import("./reader");

    const result = await resetReaderMfa(
      { readerId: READER_ID, tenantId: "TENANT001" },
      "en"
    );

    expect(mockResetReaderMfa).toHaveBeenCalledWith(
      { readerId: READER_ID, tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toEqual({ ok: true });
  });

  it("words a removal refused on the caller's own account", async () => {
    mockResetReaderMfa.mockRejectedValue(
      reasonError(Code.FailedPrecondition, "OWN_ACCOUNT")
    );

    const { resetReaderMfa } = await import("./reader");

    expect(
      await resetReaderMfa({ readerId: READER_ID, tenantId: "TENANT001" }, "en")
    ).toEqual({
      message:
        "This is the account you are signed in with, so its multi-factor authentication cannot be removed here.",
      ok: false,
    });
  });

  it("words a removal refused because the account no longer has multi-factor authentication", async () => {
    mockResetReaderMfa.mockRejectedValue(
      new ConnectError("not set up", Code.FailedPrecondition)
    );

    const { resetReaderMfa } = await import("./reader");

    expect(
      await resetReaderMfa({ readerId: READER_ID, tenantId: "TENANT001" }, "en")
    ).toEqual({
      message:
        "This reader no longer has multi-factor authentication. Reload the page to see the account as it is now.",
      ok: false,
    });
  });

  it("reports any other refused removal with its own fallback", async () => {
    mockResetReaderMfa.mockRejectedValue(
      new ConnectError("unavailable", Code.Unavailable)
    );

    const { resetReaderMfa } = await import("./reader");

    const result = await resetReaderMfa(
      { readerId: READER_ID, tenantId: "TENANT001" },
      "en"
    );

    expect(result.ok).toBe(false);
  });

  it("rethrows a rejected session when removing multi-factor authentication", async () => {
    mockResetReaderMfa.mockRejectedValue(
      new ConnectError("no session", Code.Unauthenticated)
    );

    const { resetReaderMfa } = await import("./reader");

    await expect(
      resetReaderMfa({ readerId: READER_ID, tenantId: "TENANT001" }, "en")
    ).rejects.toThrow();
  });

  it("does not remove multi-factor authentication without a session", async () => {
    mockGetAccessToken.mockResolvedValue("");

    const { resetReaderMfa } = await import("./reader");

    const result = await resetReaderMfa(
      { readerId: READER_ID, tenantId: "TENANT001" },
      "en"
    );

    expect(result.ok).toBe(false);
    expect(mockResetReaderMfa).not.toHaveBeenCalled();
  });
});

describe("a failure no copy describes", () => {
  const calls: [
    name: string,
    rpc: Mock,
    call: (lib: typeof ReaderModule) => Promise<{ ok: boolean }>,
  ][] = [
    [
      "getReader",
      mockGetReader,
      (lib) => lib.getReader("TENANT001", "en", "READER00001"),
    ],
    [
      "listReaders",
      mockListReaders,
      (lib) => lib.listReaders("TENANT001", "en"),
    ],
    [
      "moderateReader",
      mockSuspendReader,
      (lib) =>
        lib.moderateReader(
          { action: "suspend", readerId: READER_ID, tenantId: "TENANT001" },
          "en"
        ),
    ],
    [
      "removeReaderIcon",
      mockRemoveReaderIcon,
      (lib) =>
        lib.removeReaderIcon(
          { readerId: READER_ID, tenantId: "TENANT001" },
          "en"
        ),
    ],
    [
      "resetReaderMfa",
      mockResetReaderMfa,
      (lib) =>
        lib.resetReaderMfa(
          { readerId: READER_ID, tenantId: "TENANT001" },
          "en"
        ),
    ],
    [
      "setReaderBirthDate",
      mockSetReaderBirthDate,
      (lib) =>
        lib.setReaderBirthDate(
          {
            birthDate: "1995-03-04",
            readerId: READER_ID,
            tenantId: "TENANT001",
          },
          "en"
        ),
    ],
  ];

  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it.each(calls)("%s rethrows it", async (_, rpc, call) => {
    const error = new ConnectError("boom", Code.Internal);
    rpc.mockRejectedValueOnce(error);

    await expect(call(await import("./reader"))).rejects.toBe(error);
  });
});
