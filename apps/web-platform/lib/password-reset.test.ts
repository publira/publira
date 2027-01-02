import {
  BadRequestSchema,
  Code,
  ConnectError,
  ErrorInfoSchema,
} from "@publira/api-client/errors";
import { describe, expect, it, vi } from "vitest";

import {
  confirmPlatformPasswordReset,
  readPlatformPasswordResetLink,
  requestPlatformPasswordReset,
} from "./password-reset";

const {
  mockConfirmPasswordReset,
  mockRequestPasswordReset,
  mockVerifyPasswordResetToken,
} = vi.hoisted(() => ({
  mockConfirmPasswordReset: vi.fn(),
  mockRequestPasswordReset: vi.fn(),
  mockVerifyPasswordResetToken: vi.fn(),
}));

vi.mock("next/headers", () => ({
  headers: () =>
    Promise.resolve(new Headers({ "x-forwarded-for": "203.0.113.7" })),
}));

vi.mock("@publira/api-client/platform/client", () => ({
  createPlatformApiClient: () => ({
    auth: {
      confirmPasswordReset: mockConfirmPasswordReset,
      requestPasswordReset: mockRequestPasswordReset,
      verifyPasswordResetToken: mockVerifyPasswordResetToken,
    },
    setup: {},
  }),
}));

describe("requestPlatformPasswordReset", () => {
  it("returns requested unchanged when the API succeeds", async () => {
    mockRequestPasswordReset.mockResolvedValueOnce({ requested: true });

    await expect(
      requestPlatformPasswordReset("operator@example.com", "en")
    ).resolves.toEqual({ ok: true, requested: true });
  });

  it("names the operator's address, so the mail allowance is theirs rather than the console's", async () => {
    mockRequestPasswordReset.mockResolvedValueOnce({ requested: true });

    await requestPlatformPasswordReset("operator@example.com", "en");

    expect(mockRequestPasswordReset).toHaveBeenCalledWith(
      { email: "operator@example.com" },
      { headers: { "X-Forwarded-For": "203.0.113.7" } }
    );
  });

  it("replaces invalid_argument with email-specific copy", async () => {
    mockRequestPasswordReset.mockRejectedValueOnce(
      new ConnectError("invalid email", Code.InvalidArgument)
    );

    await expect(
      requestPlatformPasswordReset("invalid", "en")
    ).resolves.toEqual({
      message: "Check the email address.",
      ok: false,
    });
  });

  it("words that copy in the locale it was given, so locale=ja is Japanese", async () => {
    mockRequestPasswordReset.mockRejectedValueOnce(
      new ConnectError("invalid email", Code.InvalidArgument)
    );

    await expect(
      requestPlatformPasswordReset("invalid", "ja")
    ).resolves.toEqual({
      message: "メールアドレスを確認してください。",
      ok: false,
    });
  });

  it("rejects an empty email address with localized copy without calling RPC", async () => {
    await expect(requestPlatformPasswordReset("   ", "en")).resolves.toEqual({
      message: "Enter your email address.",
      ok: false,
    });
    expect(mockRequestPasswordReset).not.toHaveBeenCalled();
  });

  it("propagates unclassified RPC errors", async () => {
    mockRequestPasswordReset.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    await expect(
      requestPlatformPasswordReset("operator@example.com", "en")
    ).rejects.toThrow("boom");
  });
});

describe("confirmPlatformPasswordReset", () => {
  const TOKEN = "a".repeat(64);

  it("treats failed_precondition as an expired link", async () => {
    mockConfirmPasswordReset.mockRejectedValueOnce(
      new ConnectError("expired", Code.FailedPrecondition)
    );

    await expect(
      confirmPlatformPasswordReset(TOKEN, "new-password", "en")
    ).resolves.toEqual({
      message: "This reset link has expired. Request the reset email again.",
      ok: false,
      reason: "expired",
    });
  });

  // The API leaves the link unspent when it refuses the password, so a refusal
  // for the password keeps the operator on the form rather than the
  // invalid-link screen.
  it.each([
    ["PASSWORD_TOO_SHORT", "Enter a password of at least 8 characters."],
    ["PASSWORD_TOO_LONG", "This password is too long. Enter a shorter one."],
    [
      "PASSWORD_TOO_COMMON",
      "This password is too common to use, or is your email address. Enter a different one.",
    ],
  ])(
    "keeps the form open saying why the API refused the password (%s)",
    async (reason, message) => {
      mockConfirmPasswordReset.mockRejectedValueOnce(
        new ConnectError("refused", Code.InvalidArgument, undefined, [
          {
            desc: BadRequestSchema,
            value: { fieldViolations: [{ field: "new_password", reason }] },
          },
        ])
      );

      await expect(
        confirmPlatformPasswordReset(TOKEN, "short", "en")
      ).resolves.toEqual({ message, ok: false, reason: "password" });
    }
  );

  it("does not call the link expired when the password sign-in is off", async () => {
    mockConfirmPasswordReset.mockRejectedValueOnce(
      new ConnectError("off", Code.FailedPrecondition, undefined, [
        {
          desc: ErrorInfoSchema,
          value: { domain: "publira", reason: "PASSWORD_SIGN_IN_DISABLED" },
        },
      ])
    );

    await expect(
      confirmPlatformPasswordReset(TOKEN, "new-password", "en")
    ).resolves.toEqual({
      message:
        "Password sign-in to this console is off. Reload the screen and continue with Google or Microsoft.",
      ok: false,
      reason: "password",
    });
  });

  it("treats not_found as an invalid link", async () => {
    mockConfirmPasswordReset.mockRejectedValueOnce(
      new ConnectError("unknown token", Code.NotFound)
    );

    await expect(
      confirmPlatformPasswordReset(TOKEN, "new-password", "en")
    ).resolves.toEqual({
      message: "This reset link is invalid. Request the reset email again.",
      ok: false,
      reason: "invalid",
    });
  });

  it("sends the new password with the spaces typed around it", async () => {
    mockConfirmPasswordReset.mockResolvedValueOnce({ confirmed: true });

    await confirmPlatformPasswordReset(TOKEN, "  correct horse  ", "en");

    expect(mockConfirmPasswordReset).toHaveBeenCalledWith(
      expect.objectContaining({ newPassword: "  correct horse  " }),
      expect.anything()
    );
  });

  it("rejects an empty password without calling RPC", async () => {
    await expect(
      confirmPlatformPasswordReset(TOKEN, "   ", "en")
    ).resolves.toEqual({
      message: "Enter a new password.",
      ok: false,
      reason: "system",
    });
    expect(mockConfirmPasswordReset).not.toHaveBeenCalled();
  });

  it("propagates unclassified RPC errors", async () => {
    mockConfirmPasswordReset.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    await expect(
      confirmPlatformPasswordReset(TOKEN, "new-password", "en")
    ).rejects.toThrow("boom");
  });
});

describe("readPlatformPasswordResetLink", () => {
  it("says whether the link sets an account up with a provider, for the operator's address", async () => {
    mockVerifyPasswordResetToken.mockResolvedValueOnce({
      acceptsIdToken: true,
      valid: true,
    });

    await expect(readPlatformPasswordResetLink("token")).resolves.toEqual({
      acceptsProvider: true,
      valid: true,
    });
    expect(mockVerifyPasswordResetToken).toHaveBeenCalledWith(
      { token: "token" },
      { headers: { "X-Forwarded-For": "203.0.113.7" } }
    );
  });

  it("does not know while the API is down", async () => {
    mockVerifyPasswordResetToken.mockRejectedValueOnce(
      new ConnectError("down", Code.Unavailable)
    );

    await expect(readPlatformPasswordResetLink("token")).resolves.toBeNull();
  });
});
