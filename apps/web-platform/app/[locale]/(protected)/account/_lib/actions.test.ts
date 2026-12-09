import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as LocaleModule from "#lib/locale";
import { getMessagesFor } from "#lib/messages";

const { mockAssertSameOrigin, mockRequestPlatformEmailChange } = vi.hoisted(
  () => ({
    mockAssertSameOrigin: vi.fn(),
    mockRequestPlatformEmailChange: vi.fn(),
  })
);

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/auth-session", () => ({
  withPlatformSessionReauth: <T>(run: () => Promise<T>) => run(),
}));

vi.mock("#lib/email-change", () => ({
  requestPlatformEmailChange: mockRequestPlatformEmailChange,
}));

vi.mock("#lib/locale", async (importOriginal) => {
  const actual = await importOriginal<typeof LocaleModule>();

  return { ...actual, getPlatformLocale: () => Promise.resolve("en") };
});

const emailChangeForm = (overrides: Record<string, string> = {}): FormData => {
  const fields = {
    current_email: "operator@example.com",
    current_password: "correct horse battery staple",
    new_email: "operator@example.org",
    ...overrides,
  };

  const data = new FormData();

  for (const [name, value] of Object.entries(fields)) {
    data.set(name, value);
  }

  return data;
};

describe("requestPlatformEmailChangeAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("asks the API to confirm the new address and says the link is on its way", async () => {
    mockRequestPlatformEmailChange.mockResolvedValueOnce({ ok: true });
    const t = await getMessagesFor("en");

    const { requestPlatformEmailChangeAction } = await import("./actions");

    await expect(
      requestPlatformEmailChangeAction(null, emailChangeForm())
    ).resolves.toEqual({
      message: t("platform.settings.email_change_success"),
      ok: true,
    });
    expect(mockRequestPlatformEmailChange).toHaveBeenCalledWith(
      "operator@example.com",
      "operator@example.org",
      "correct horse battery staple",
      "en"
    );
  });

  it("answers the API's refusal on the form", async () => {
    mockRequestPlatformEmailChange.mockResolvedValueOnce({
      message: "The password is incorrect.",
      ok: false,
    });

    const { requestPlatformEmailChangeAction } = await import("./actions");

    await expect(
      requestPlatformEmailChangeAction(null, emailChangeForm())
    ).resolves.toEqual({ message: "The password is incorrect.", ok: false });
  });

  it("refuses a form without a new address before calling the API", async () => {
    const { requestPlatformEmailChangeAction } = await import("./actions");

    await expect(
      requestPlatformEmailChangeAction(null, emailChangeForm({ new_email: "" }))
    ).resolves.toMatchObject({ ok: false });
    expect(mockRequestPlatformEmailChange).not.toHaveBeenCalled();
  });

  it("refuses a cross-origin submission before calling the API", async () => {
    mockAssertSameOrigin.mockRejectedValueOnce(new Error("forbidden"));

    const { requestPlatformEmailChangeAction } = await import("./actions");

    await expect(
      requestPlatformEmailChangeAction(null, emailChangeForm())
    ).rejects.toThrow("forbidden");
    expect(mockRequestPlatformEmailChange).not.toHaveBeenCalled();
  });
});
