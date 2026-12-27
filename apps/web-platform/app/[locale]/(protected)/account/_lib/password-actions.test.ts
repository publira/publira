import { PASSWORD_MIN_LENGTH } from "@publira/utils/password";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { platformAuditLogsCacheTag } from "#lib/audit-logs";
import type * as LocaleModule from "#lib/locale";
import { getMessagesFor } from "#lib/messages";

import { changePlatformPasswordAction } from "./password-actions";

const {
  mockAssertSameOrigin,
  mockChangePlatformPassword,
  mockClearStepUpCookie,
  mockUpdateTag,
  mockWritePlatformSessionCookie,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockChangePlatformPassword: vi.fn(),
  mockClearStepUpCookie: vi.fn(),
  mockUpdateTag: vi.fn(),
  mockWritePlatformSessionCookie: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
  updateTag: mockUpdateTag,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/auth-session", () => ({
  withPlatformSessionReauth: <T>(run: () => Promise<T>) => run(),
}));

vi.mock("#lib/password-change", () => ({
  changePlatformPassword: mockChangePlatformPassword,
}));

vi.mock("#lib/session-cookie", () => ({
  writePlatformSessionCookie: mockWritePlatformSessionCookie,
}));

vi.mock("#lib/step-up", () => ({ clearStepUpCookie: mockClearStepUpCookie }));

vi.mock("#lib/locale", async (importOriginal) => {
  const actual = await importOriginal<typeof LocaleModule>();

  return { ...actual, getPlatformLocale: () => Promise.resolve("en") };
});

const session = { accessToken: "replacement" };

const passwordForm = (overrides: Record<string, string> = {}): FormData => {
  const data = new FormData();

  for (const [name, value] of Object.entries({
    confirm_password: "new-password",
    current_password: "current-password",
    new_password: "new-password",
    ...overrides,
  })) {
    data.set(name, value);
  }

  return data;
};

describe("changePlatformPasswordAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("keeps the operator signed in on the session the change answered", async () => {
    mockChangePlatformPassword.mockResolvedValueOnce({ ok: true, session });
    const t = await getMessagesFor("en");

    await expect(
      changePlatformPasswordAction(null, passwordForm())
    ).resolves.toEqual({
      message: t("platform.settings.password_change_success"),
      ok: true,
    });
    expect(mockChangePlatformPassword).toHaveBeenCalledExactlyOnceWith(
      "current-password",
      "new-password",
      "en"
    );
    expect(mockWritePlatformSessionCookie).toHaveBeenCalledExactlyOnceWith(
      session
    );
    expect(mockClearStepUpCookie).toHaveBeenCalledOnce();
    expect(mockUpdateTag).toHaveBeenCalledExactlyOnceWith(
      platformAuditLogsCacheTag
    );
  });

  it("answers a wrong current password on its field and leaves the session alone", async () => {
    const refusal = {
      fieldErrors: { currentPassword: "The password is incorrect." },
      message: "Check what you entered.",
      ok: false,
    };

    mockChangePlatformPassword.mockResolvedValueOnce(refusal);

    await expect(
      changePlatformPasswordAction(null, passwordForm())
    ).resolves.toEqual(refusal);
    expect(mockWritePlatformSessionCookie).not.toHaveBeenCalled();
    expect(mockClearStepUpCookie).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("refuses what the API would before calling it, on the field at fault", async () => {
    const t = await getMessagesFor("en");
    const required = t("platform.auth.fields.validation.password_required");

    const cases = [
      [{ current_password: "" }, { currentPassword: required }],
      [
        { confirm_password: "short", new_password: "short" },
        {
          newPassword: t("platform.auth.fields.validation.password_too_short", {
            count: PASSWORD_MIN_LENGTH,
          }),
        },
      ],
      [
        { confirm_password: "something-else" },
        {
          confirmPassword: t(
            "platform.auth.confirm_password.validation.password_mismatch"
          ),
        },
      ],
      [
        {
          confirm_password: "current-password",
          new_password: "current-password",
        },
        {
          newPassword: t(
            "platform.settings.validation.password_change_unchanged"
          ),
        },
      ],
    ] as const;

    const results = await Promise.all(
      cases.map(([overrides]) =>
        changePlatformPasswordAction(null, passwordForm(overrides))
      )
    );

    expect(results).toEqual(
      cases.map(([, fieldErrors]) => ({
        fieldErrors,
        message: t("errors.validation"),
        ok: false,
      }))
    );
    expect(mockChangePlatformPassword).not.toHaveBeenCalled();
  });

  it("refuses a cross-origin submission before calling the API", async () => {
    mockAssertSameOrigin.mockRejectedValueOnce(new Error("forbidden"));

    await expect(
      changePlatformPasswordAction(null, passwordForm())
    ).rejects.toThrow("forbidden");
    expect(mockChangePlatformPassword).not.toHaveBeenCalled();
  });
});
