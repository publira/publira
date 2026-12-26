import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  endSessionOnce,
  expectSignInRedirect,
} from "#lib/auth-session.testing";

const TENANT_ID = "0194f3c0-0000-7000-8000-000000000001";

const {
  mockAssertSameOrigin,
  mockGetAccessToken,
  mockModerateReader,
  mockRedirect,
  mockRemoveReaderIcon,
  mockResetReaderMfa,
  mockSetReaderBirthDate,
  mockUpdateTag,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockGetAccessToken: vi.fn(() => Promise.resolve("session-token")),
  mockModerateReader: vi.fn(),
  mockRedirect: vi.fn(),
  mockRemoveReaderIcon: vi.fn(),
  mockResetReaderMfa: vi.fn(),
  mockSetReaderBirthDate: vi.fn(),
  mockUpdateTag: vi.fn(),
}));

vi.mock("next/headers", async () => {
  const { requestWithoutSession } = await import("#lib/auth-session.testing");

  return requestWithoutSession;
});

vi.mock("#lib/locale", () => ({
  getAdminLocale: () => Promise.resolve("en"),
}));

vi.mock("next/cache", () => ({ updateTag: mockUpdateTag }));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("#lib/reader", () => ({
  moderateReader: mockModerateReader,
  removeReaderIcon: mockRemoveReaderIcon,
  resetReaderMfa: mockResetReaderMfa,
  setReaderBirthDate: mockSetReaderBirthDate,
}));

vi.mock("#lib/tenant-members", () => ({
  tenantMembersCacheTag: (tenantId: string) => `tenant:${tenantId}:members`,
}));

vi.mock("#lib/purchase", () => ({
  purchasesCacheTag: (tenantId: string) => `tenant:${tenantId}:purchases`,
}));

vi.mock("#lib/promotion-code", () => ({
  promotionCodesCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:promotion-codes`,
}));

vi.mock("#lib/access-ticket", () => ({
  accessTicketsCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:access-tickets`,
}));

const READER_ID = "01920000-0000-7000-8000-000000000001";

const readerForm = (): FormData => {
  const data = new FormData();
  data.set("tenant_id", TENANT_ID);
  data.set("public_id", "SeedMMBRAAA1");
  data.set("reader_id", READER_ID);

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

describe("reader moderation actions", () => {
  it.each([
    ["suspendReaderAction", "suspend", "/readers/SeedMMBRAAA1?suspended=1"],
    [
      "unsuspendReaderAction",
      "unsuspend",
      "/readers/SeedMMBRAAA1?unsuspended=1",
    ],
  ] as const)(
    "%s clears only the member list a staff account appears in",
    async (name, action, destination) => {
      mockModerateReader.mockResolvedValueOnce({ ok: true });
      const actions = await import("./actions");

      await actions[name](null, readerForm());

      expect(mockModerateReader).toHaveBeenCalledWith(
        { action, readerId: READER_ID, tenantId: TENANT_ID },
        "en"
      );
      expect(mockUpdateTag.mock.calls).toEqual([
        [`tenant:${TENANT_ID}:members`],
      ]);
      expect(mockRedirect).toHaveBeenCalledWith(destination);
    }
  );

  it("deleteReaderAction also clears the purchases, promotion codes, and access tickets that named the reader", async () => {
    mockModerateReader.mockResolvedValueOnce({ ok: true });
    const { deleteReaderAction } = await import("./actions");

    await deleteReaderAction(null, readerForm());

    expect(mockModerateReader).toHaveBeenCalledWith(
      { action: "delete", readerId: READER_ID, tenantId: TENANT_ID },
      "en"
    );
    expect(mockUpdateTag.mock.calls).toEqual([
      [`tenant:${TENANT_ID}:members`],
      [`tenant:${TENANT_ID}:purchases`],
      [`tenant:${TENANT_ID}:promotion-codes`],
      [`tenant:${TENANT_ID}:access-tickets`],
    ]);
    expect(mockRedirect).toHaveBeenCalledWith("/readers?deleted=1");
  });

  it("leaves the member list alone when the API refused", async () => {
    mockModerateReader.mockResolvedValueOnce({
      message: "This account is the tenant's last active tenant admin.",
      ok: false,
    });
    const { suspendReaderAction } = await import("./actions");

    const result = await suspendReaderAction(null, readerForm());

    expect(result).toEqual({
      message: "This account is the tenant's last active tenant admin.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});

describe("removeReaderIconAction", () => {
  it("removes the icon and returns to the reader's page with its toast", async () => {
    mockRemoveReaderIcon.mockResolvedValueOnce({ ok: true });
    const { removeReaderIconAction } = await import("./actions");

    await removeReaderIconAction(null, readerForm());

    expect(mockAssertSameOrigin).toHaveBeenCalled();
    expect(mockRemoveReaderIcon).toHaveBeenCalledWith(
      { readerId: READER_ID, tenantId: TENANT_ID },
      "en"
    );
    expect(mockRedirect).toHaveBeenCalledWith(
      "/readers/SeedMMBRAAA1?icon_removed=1"
    );
  });

  it("shows the refusal beside the button and stays on the page", async () => {
    mockRemoveReaderIcon.mockResolvedValueOnce({
      message: "Could not remove the icon. Please try again later.",
      ok: false,
    });
    const { removeReaderIconAction } = await import("./actions");

    const result = await removeReaderIconAction(null, readerForm());

    expect(result).toEqual({
      message: "Could not remove the icon. Please try again later.",
      ok: false,
    });
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("calls nothing for a form that names no reader", async () => {
    const data = readerForm();
    data.delete("reader_id");
    const { removeReaderIconAction } = await import("./actions");

    const result = await removeReaderIconAction(null, data);

    expect(result?.ok).toBe(false);
    expect(mockRemoveReaderIcon).not.toHaveBeenCalled();
  });
});

describe("resetReaderMfaAction", () => {
  it("removes two-step verification and returns to the reader's page with its toast", async () => {
    mockResetReaderMfa.mockResolvedValueOnce({ ok: true });
    const { resetReaderMfaAction } = await import("./actions");

    await resetReaderMfaAction(null, readerForm());

    expect(mockAssertSameOrigin).toHaveBeenCalled();
    expect(mockResetReaderMfa).toHaveBeenCalledWith(
      { readerId: READER_ID, tenantId: TENANT_ID },
      "en"
    );
    expect(mockRedirect).toHaveBeenCalledWith(
      "/readers/SeedMMBRAAA1?mfa_removed=1"
    );
  });

  it("shows the refusal beside the button and stays on the page", async () => {
    mockResetReaderMfa.mockResolvedValueOnce({
      message: "This reader no longer has two-step verification.",
      ok: false,
    });
    const { resetReaderMfaAction } = await import("./actions");

    const result = await resetReaderMfaAction(null, readerForm());

    expect(result).toEqual({
      message: "This reader no longer has two-step verification.",
      ok: false,
    });
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("calls nothing for a form that names no reader", async () => {
    const data = readerForm();
    data.delete("reader_id");
    const { resetReaderMfaAction } = await import("./actions");

    const result = await resetReaderMfaAction(null, data);

    expect(result?.ok).toBe(false);
    expect(mockResetReaderMfa).not.toHaveBeenCalled();
  });
});

const birthDateForm = (birthDate: string): FormData => {
  const data = readerForm();

  data.set("birth_date", birthDate);

  return data;
};

describe("setReaderBirthDateAction", () => {
  it("saves the date and returns to the reader's page with its toast", async () => {
    mockSetReaderBirthDate.mockResolvedValueOnce({ ok: true });
    const { setReaderBirthDateAction } = await import("./actions");

    await setReaderBirthDateAction(null, birthDateForm(" 2001-04-02 "));

    expect(mockSetReaderBirthDate).toHaveBeenCalledWith(
      { birthDate: "2001-04-02", readerId: READER_ID, tenantId: TENANT_ID },
      "en"
    );
    expect(mockRedirect).toHaveBeenCalledWith(
      "/readers/SeedMMBRAAA1?birth_date_updated=1"
    );
  });

  it("sends an empty date, which clears the stored one", async () => {
    mockSetReaderBirthDate.mockResolvedValueOnce({ ok: true });
    const { setReaderBirthDateAction } = await import("./actions");

    await setReaderBirthDateAction(null, birthDateForm(""));

    expect(mockSetReaderBirthDate).toHaveBeenCalledWith(
      { birthDate: "", readerId: READER_ID, tenantId: TENANT_ID },
      "en"
    );
  });

  it("refuses a value that is not a calendar date without asking the API", async () => {
    const { setReaderBirthDateAction } = await import("./actions");

    const result = await setReaderBirthDateAction(
      null,
      birthDateForm("2001-02-30")
    );

    expect(result).toEqual({
      message: "Enter the birth date as a past calendar date.",
      ok: false,
    });
    expect(mockSetReaderBirthDate).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("shows the refusal beside the field and stays on the page", async () => {
    mockSetReaderBirthDate.mockResolvedValueOnce({
      message: "Enter a date in the past.",
      ok: false,
    });
    const { setReaderBirthDateAction } = await import("./actions");

    const result = await setReaderBirthDateAction(
      null,
      birthDateForm("2999-01-01")
    );

    expect(result).toEqual({ message: "Enter a date in the past.", ok: false });
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("calls nothing for a form that names no reader", async () => {
    const data = birthDateForm("2001-04-02");

    data.delete("reader_id");
    const { setReaderBirthDateAction } = await import("./actions");

    const result = await setReaderBirthDateAction(null, data);

    expect(result?.ok).toBe(false);
    expect(mockSetReaderBirthDate).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});

/** A form carrying every field any of the reader Actions reads. */
const everyFieldForm = (): FormData => {
  const data = readerForm();
  data.set("birth_date", "2001-04-02");

  return data;
};

const expectNothingSent = () => {
  expect(mockModerateReader).not.toHaveBeenCalled();
  expect(mockSetReaderBirthDate).not.toHaveBeenCalled();
  expect(mockRemoveReaderIcon).not.toHaveBeenCalled();
  expect(mockResetReaderMfa).not.toHaveBeenCalled();
  expect(mockUpdateTag).not.toHaveBeenCalled();
};

describe("a write the request may not make", () => {
  const writes = [
    "suspendReaderAction",
    "unsuspendReaderAction",
    "setReaderBirthDateAction",
    "removeReaderIconAction",
    "resetReaderMfaAction",
    "deleteReaderAction",
  ] as const;

  it.each(writes)(
    "%s is refused for a request from another origin",
    async (name) => {
      mockAssertSameOrigin.mockRejectedValueOnce(
        new Error("cross-origin request")
      );
      const actions = await import("./actions");

      await expect(actions[name](null, everyFieldForm())).rejects.toThrow(
        "cross-origin request"
      );

      expectNothingSent();
      expect(mockRedirect).not.toHaveBeenCalled();
    }
  );

  it.each(writes)(
    "%s goes to sign-in for a request without a session",
    async (name) => {
      await endSessionOnce(mockGetAccessToken, mockRedirect);
      const actions = await import("./actions");

      await expectSignInRedirect(actions[name](null, everyFieldForm()));

      expectNothingSent();
    }
  );
});
