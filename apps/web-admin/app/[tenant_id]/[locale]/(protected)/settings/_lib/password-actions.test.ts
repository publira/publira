import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  endSessionOnce,
  expectSignInRedirect,
} from "#lib/auth-session.testing";

const {
  mockAssertSameOrigin,
  mockChangeAdminPassword,
  mockClearStepUpCookie,
  mockGetAccessToken,
  mockWriteAdminSessionCookie,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockChangeAdminPassword: vi.fn(),
  mockClearStepUpCookie: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockWriteAdminSessionCookie: vi.fn(),
}));

vi.mock("next/headers", async () => {
  const { requestWithoutSession } = await import("#lib/auth-session.testing");

  return requestWithoutSession;
});

vi.mock("#lib/locale", () => ({
  getAdminLocale: () => Promise.resolve("en"),
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/session", () => ({ getAccessToken: mockGetAccessToken }));

vi.mock("#lib/auth", () => ({ changeAdminPassword: mockChangeAdminPassword }));

vi.mock("#lib/session-cookie", () => ({
  writeAdminSessionCookie: mockWriteAdminSessionCookie,
}));

vi.mock("#lib/step-up", () => ({ clearStepUpCookie: mockClearStepUpCookie }));

const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CHECK_THE_FORM = "Please check the information you entered.";

const passwordFormData = (values: Record<string, string> = {}): FormData => {
  const data = new FormData();

  for (const [name, value] of Object.entries({
    confirm_password: "new-password",
    current_password: "current-password",
    new_password: "new-password",
    tenant_id: TENANT_ID,
    ...values,
  })) {
    data.set(name, value);
  }

  return data;
};

// Evaluating the Action's module graph for the first time takes far longer
// than any test's own work, so it is paid here rather than inside one test's
// timeout.
beforeAll(async () => {
  await import("./password-actions");
});

describe("changePasswordAction", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("changes the password as typed and takes the session that replaces the ended one", async () => {
    const session = {
      accessToken: "replacement-token",
      expiresAt: Temporal.Instant.from("2026-09-03T00:00:00Z"),
      ok: true,
    };

    mockChangeAdminPassword.mockResolvedValueOnce(session);

    const { changePasswordAction } = await import("./password-actions");

    await expect(
      changePasswordAction(
        null,
        passwordFormData({
          confirm_password: " new-password ",
          current_password: " current-password ",
          new_password: " new-password ",
        })
      )
    ).resolves.toEqual({
      message:
        "Your password has been changed. Your other devices have been signed out.",
      ok: true,
    });

    expect(mockChangeAdminPassword).toHaveBeenCalledWith(
      TENANT_ID,
      " current-password ",
      " new-password ",
      "en"
    );
    expect(mockWriteAdminSessionCookie).toHaveBeenCalledWith(
      TENANT_ID,
      session
    );
    expect(mockClearStepUpCookie).toHaveBeenCalledOnce();
  });

  it("sends a write without a session to sign-in", async () => {
    await endSessionOnce(mockGetAccessToken);
    const { changePasswordAction } = await import("./password-actions");

    await expectSignInRedirect(
      changePasswordAction(
        null,
        passwordFormData({
          confirm_password: "new-password",
          current_password: "current-password",
          new_password: "new-password",
        })
      )
    );
    expect(mockChangeAdminPassword).not.toHaveBeenCalled();
  });

  it("keeps the session and names the field when the current password is wrong", async () => {
    const refusal = {
      fieldErrors: { currentPassword: "That password is not correct." },
      message: CHECK_THE_FORM,
      ok: false,
    };

    mockChangeAdminPassword.mockResolvedValueOnce(refusal);

    const { changePasswordAction } = await import("./password-actions");

    await expect(
      changePasswordAction(null, passwordFormData())
    ).resolves.toEqual({
      ...refusal,
      fieldErrors: { current_password: refusal.fieldErrors.currentPassword },
    });

    expect(mockWriteAdminSessionCookie).not.toHaveBeenCalled();
    expect(mockClearStepUpCookie).not.toHaveBeenCalled();
  });

  it.each([
    [
      "a blank current password",
      { current_password: "" },
      { current_password: "Enter your password." },
    ],
    [
      "a new password that is too short",
      { confirm_password: "short", new_password: "short" },
      { new_password: "Enter a password of at least 8 characters." },
    ],
    [
      "a new password that is too long",
      { confirm_password: "a".repeat(73), new_password: "a".repeat(73) },
      { new_password: "This password is too long. Enter a shorter one." },
    ],
    [
      "a confirmation that does not match",
      { confirm_password: "another-password" },
      {
        confirm_password:
          "The passwords do not match. Enter the same password in both fields.",
      },
    ],
    [
      "the current password as the new one",
      {
        confirm_password: "current-password",
        new_password: "current-password",
      },
      {
        new_password:
          "Enter a new password that is different from your current one.",
      },
    ],
  ])("refuses %s before anything is sent", async (_, values, fieldErrors) => {
    const { changePasswordAction } = await import("./password-actions");

    await expect(
      changePasswordAction(null, passwordFormData(values))
    ).resolves.toEqual({ fieldErrors, message: CHECK_THE_FORM, ok: false });

    expect(mockChangeAdminPassword).not.toHaveBeenCalled();
  });

  it("refuses a malformed tenant ID before anything is sent", async () => {
    const { changePasswordAction } = await import("./password-actions");

    await expect(
      changePasswordAction(
        null,
        passwordFormData({ tenant_id: "not-a-tenant" })
      )
    ).rejects.toThrow("tenant_id is missing or is not a tenant id");

    expect(mockChangeAdminPassword).not.toHaveBeenCalled();
  });

  it("refuses a cross-origin request before anything is sent", async () => {
    mockAssertSameOrigin.mockRejectedValueOnce(
      new Error("cross-origin request")
    );

    const { changePasswordAction } = await import("./password-actions");

    await expect(
      changePasswordAction(null, passwordFormData())
    ).rejects.toThrow("cross-origin request");

    expect(mockChangeAdminPassword).not.toHaveBeenCalled();
  });
});
