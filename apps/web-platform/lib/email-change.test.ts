import {
  BadRequestSchema,
  Code,
  ConnectError,
} from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  confirmPlatformEmailChange,
  requestPlatformEmailChange,
} from "./email-change";
import { getMessagesFor } from "./messages";
import type { PlatformMessageAccessor } from "./messages";

const {
  mockBuildClientAddressHeaders,
  mockConfirmEmailChange,
  mockRequestEmailChange,
  mockResolveAccessToken,
} = vi.hoisted(() => ({
  mockBuildClientAddressHeaders: vi.fn(),
  mockConfirmEmailChange: vi.fn(),
  mockRequestEmailChange: vi.fn(),
  mockResolveAccessToken: vi.fn(),
}));

vi.mock("./api-client", () => ({
  apiClient: {
    auth: {
      confirmEmailChange: mockConfirmEmailChange,
      requestEmailChange: mockRequestEmailChange,
    },
  },
  buildClientAddressHeaders: mockBuildClientAddressHeaders,
  buildSessionHeaders: (token: string) => ({ token }),
}));

vi.mock("./session", () => ({
  resolveAccessToken: mockResolveAccessToken,
}));

beforeEach(() => {
  mockBuildClientAddressHeaders.mockResolvedValue({});
  mockResolveAccessToken.mockResolvedValue("access-token");
});

const fieldViolation = (field: string): ConnectError =>
  new ConnectError("refused", Code.InvalidArgument, undefined, [
    { desc: BadRequestSchema, value: { fieldViolations: [{ field }] } },
  ]);

const requestChange = () =>
  requestPlatformEmailChange(
    "current@example.com",
    "new@example.com",
    "current-password",
    "en"
  );

describe("requestPlatformEmailChange", () => {
  it("sends the addresses trimmed and the password as typed", async () => {
    mockRequestEmailChange.mockResolvedValueOnce({ requested: true });

    await expect(
      requestPlatformEmailChange(
        " current@example.com ",
        " new@example.com ",
        " current-password ",
        "en"
      )
    ).resolves.toEqual({ ok: true, requested: true });
    expect(mockRequestEmailChange).toHaveBeenCalledExactlyOnceWith(
      {
        currentEmail: "current@example.com",
        currentPassword: " current-password ",
        newEmail: "new@example.com",
      },
      { token: "access-token" }
    );
  });

  it("asks for a sign-in without calling the API when there is no session", async () => {
    mockResolveAccessToken.mockResolvedValueOnce("");
    const t = await getMessagesFor("en");

    await expect(requestChange()).resolves.toEqual({
      message: t("errors.rpc.unauthenticated"),
      ok: false,
    });
    expect(mockRequestEmailChange).not.toHaveBeenCalled();
  });

  it.each([
    ["current address", " ", "new@example.com", "current-password"],
    ["new address", "current@example.com", " ", "current-password"],
    ["password", "current@example.com", "new@example.com", ""],
  ])(
    "refuses an empty %s without calling the API",
    async (_field, currentEmail, newEmail, currentPassword) => {
      const t = await getMessagesFor("en");

      await expect(
        requestPlatformEmailChange(
          currentEmail,
          newEmail,
          currentPassword,
          "en"
        )
      ).resolves.toEqual({
        message: t("platform.settings.validation.email_change_fields_required"),
        ok: false,
      });
      expect(mockRequestEmailChange).not.toHaveBeenCalled();
    }
  );

  it.each([
    [
      "a wrong current password",
      fieldViolation("current_password"),
      (t: PlatformMessageAccessor) =>
        t("platform.settings.errors.wrong_password"),
    ],
    [
      "any other invalid argument",
      fieldViolation("new_email"),
      (t: PlatformMessageAccessor) => t("errors.validation"),
    ],
    [
      "an address already in use",
      new ConnectError("taken", Code.AlreadyExists),
      (t: PlatformMessageAccessor) =>
        t("platform.settings.errors.email_in_use"),
    ],
  ])("says that the API refused %s", async (_refusal, failure, message) => {
    mockRequestEmailChange.mockRejectedValueOnce(failure);
    const t = await getMessagesFor("en");

    await expect(requestChange()).resolves.toEqual({
      message: message(t),
      ok: false,
    });
  });

  it.each([Code.Unauthenticated, Code.Internal])(
    "leaves code %s to the caller",
    async (code) => {
      const failure = new ConnectError("boom", code);
      mockRequestEmailChange.mockRejectedValueOnce(failure);

      await expect(requestChange()).rejects.toBe(failure);
    }
  );
});

describe("confirmPlatformEmailChange", () => {
  it("returns the API's answer", async () => {
    mockConfirmEmailChange.mockResolvedValueOnce({
      changed: false,
      confirmed: true,
      pendingConfirmationFor: "new_email",
    });

    await expect(confirmPlatformEmailChange("token_abc")).resolves.toEqual({
      changed: false,
      confirmed: true,
      pendingConfirmationFor: "new_email",
    });
    expect(mockConfirmEmailChange).toHaveBeenCalledWith(
      { token: "token_abc" },
      {}
    );
  });

  it("answers null when the API refuses the token", async () => {
    mockConfirmEmailChange.mockRejectedValueOnce(
      new ConnectError("expired", Code.InvalidArgument)
    );

    await expect(confirmPlatformEmailChange("token_abc")).resolves.toBeNull();
  });

  it("lets a failure no screen copy describes reach the error boundary", async () => {
    const failure = new ConnectError("boom", Code.Internal);
    mockConfirmEmailChange.mockRejectedValueOnce(failure);

    await expect(confirmPlatformEmailChange("token_abc")).rejects.toBe(failure);
  });
});
