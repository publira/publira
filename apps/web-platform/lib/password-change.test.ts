import {
  BadRequestSchema,
  Code,
  ConnectError,
  RPC_FIELD_VIOLATION_REASON,
} from "@publira/api-client/errors";
import { PASSWORD_MIN_LENGTH } from "@publira/utils/password";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getMessagesFor } from "./messages";
import type { PlatformMessageAccessor } from "./messages";
import { changePlatformPassword } from "./password-change";

const { mockChangePassword, mockResolveAccessToken } = vi.hoisted(() => ({
  mockChangePassword: vi.fn(),
  mockResolveAccessToken: vi.fn(),
}));

vi.mock("./api-client", () => ({
  apiClient: { auth: { changePassword: mockChangePassword } },
  buildSessionHeaders: (token: string) => ({ token }),
}));

vi.mock("./session", () => ({ resolveAccessToken: mockResolveAccessToken }));

const fieldViolation = (field: string, reason = ""): ConnectError =>
  new ConnectError("refused", Code.InvalidArgument, undefined, [
    {
      desc: BadRequestSchema,
      value: { fieldViolations: [{ field, reason }] },
    },
  ]);

const change = () =>
  changePlatformPassword("current-password", "new-password", "en");

describe("changePlatformPassword", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockResolveAccessToken.mockResolvedValue("access-token");
  });

  it("answers the session that replaces the caller's", async () => {
    mockChangePassword.mockResolvedValueOnce({
      accessToken: { expiresAt: "2999-01-01T00:00:00Z", token: "replacement" },
    });

    await expect(change()).resolves.toEqual({
      ok: true,
      session: {
        accessToken: "replacement",
        expiresAt: Temporal.Instant.from("2999-01-01T00:00:00Z"),
      },
    });
    expect(mockChangePassword).toHaveBeenCalledExactlyOnceWith(
      { currentPassword: "current-password", newPassword: "new-password" },
      { token: "access-token" }
    );
  });

  it("puts a wrong current password on its field", async () => {
    mockChangePassword.mockRejectedValueOnce(
      fieldViolation("current_password")
    );
    const t = await getMessagesFor("en");

    await expect(change()).resolves.toEqual({
      fieldErrors: {
        currentPassword: t("platform.settings.errors.wrong_password"),
      },
      message: t("errors.validation"),
      ok: false,
    });
  });

  it.each([
    [
      RPC_FIELD_VIOLATION_REASON.passwordTooShort,
      (t: PlatformMessageAccessor) =>
        t("platform.auth.fields.validation.password_too_short", {
          count: PASSWORD_MIN_LENGTH,
        }),
    ],
    [
      RPC_FIELD_VIOLATION_REASON.passwordTooLong,
      (t: PlatformMessageAccessor) =>
        t("platform.auth.fields.validation.password_too_long"),
    ],
    [
      "",
      (t: PlatformMessageAccessor) =>
        t("platform.settings.validation.password_change_unchanged"),
    ],
  ])(
    "says why the API refused the new password (reason %j)",
    async (reason, newPassword) => {
      mockChangePassword.mockRejectedValueOnce(
        fieldViolation("new_password", reason)
      );
      const t = await getMessagesFor("en");

      await expect(change()).resolves.toEqual({
        fieldErrors: { newPassword: newPassword(t) },
        message: t("errors.validation"),
        ok: false,
      });
    }
  );

  it("answers a spent allowance on the form alone", async () => {
    mockChangePassword.mockRejectedValueOnce(
      new ConnectError("slow down", Code.ResourceExhausted)
    );
    const t = await getMessagesFor("en");

    await expect(change()).resolves.toEqual({
      message: t("errors.rpc.rate_limited"),
      ok: false,
    });
  });

  it("asks for a sign-in without calling the API when there is no session", async () => {
    mockResolveAccessToken.mockResolvedValueOnce("");
    const t = await getMessagesFor("en");

    await expect(change()).resolves.toEqual({
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    });
    expect(mockChangePassword).not.toHaveBeenCalled();
  });

  it.each([Code.Unauthenticated, Code.Internal])(
    "leaves code %s to the caller",
    async (code) => {
      const failure = new ConnectError("boom", code);
      mockChangePassword.mockRejectedValueOnce(failure);

      await expect(change()).rejects.toBe(failure);
    }
  );

  it("does not report a change that answered no session as refused", async () => {
    mockChangePassword.mockResolvedValueOnce({});

    await expect(change()).rejects.toThrow("answered no session");
  });
});
