import { describe, expect, it, vi } from "vitest";

const { mockAssertSameOrigin, mockReauthenticatePlatform, mockUpdateTag } =
  vi.hoisted(() => ({
    mockAssertSameOrigin: vi.fn(),
    mockReauthenticatePlatform: vi.fn(),
    mockUpdateTag: vi.fn(),
  }));

vi.mock("next/cache", () => ({ updateTag: mockUpdateTag }));

vi.mock("./csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("./auth-session", () => ({
  withPlatformSessionReauth: <T>(run: () => Promise<T>) => run(),
}));

vi.mock("./locale", () => ({
  getPlatformLocale: () => Promise.resolve("en"),
}));

vi.mock("./mfa", () => ({
  PLATFORM_MFA_STATUS_CACHE_TAG: "platform-mfa-status",
}));

vi.mock("./reauthentication", () => ({
  reauthenticatePlatform: mockReauthenticatePlatform,
}));

const formWith = (fields: Record<string, string>): FormData => {
  const formData = new FormData();

  for (const [name, value] of Object.entries(fields)) {
    formData.set(name, value);
  }

  return formData;
};

const submit = async (fields: Record<string, string>) => {
  const { reauthenticateAction } = await import("./reauthentication-actions");

  return reauthenticateAction({ message: "", ok: false }, formWith(fields));
};

describe("reauthenticateAction", () => {
  it("sends the password, and clears the audit log and the multi-factor authentication status", async () => {
    mockReauthenticatePlatform.mockResolvedValueOnce({ ok: true });

    await expect(submit({ password: "correct horse" })).resolves.toEqual({
      message: "",
      ok: true,
    });
    expect(mockReauthenticatePlatform).toHaveBeenCalledWith(
      { password: "correct horse" },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith("platform:audit-logs");
    expect(mockUpdateTag).toHaveBeenCalledWith("platform-mfa-status");
  });

  // The API records a refused proof too, so the audit log is stale either way.
  it("clears the same reads when the proof is refused", async () => {
    mockReauthenticatePlatform.mockResolvedValueOnce({
      fieldErrors: { password: "The password is not correct." },
      message: "The password is not correct.",
      ok: false,
    });

    await expect(submit({ password: "wrong" })).resolves.toMatchObject({
      ok: false,
    });
    expect(mockUpdateTag).toHaveBeenCalledWith("platform:audit-logs");
    expect(mockUpdateTag).toHaveBeenCalledWith("platform-mfa-status");
  });

  it("sends the code when the password is left empty", async () => {
    mockReauthenticatePlatform.mockResolvedValueOnce({ ok: true });

    await submit({ code: "123456", password: "" });

    expect(mockReauthenticatePlatform).toHaveBeenCalledWith(
      { code: "123456" },
      "en"
    );
  });

  it("sends the passkey's assertion ahead of anything typed", async () => {
    mockReauthenticatePlatform.mockResolvedValueOnce({ ok: true });

    await submit({
      code: "123456",
      confirmation_credential: '{"id":"assertion"}',
      password: "correct horse",
    });

    expect(mockReauthenticatePlatform).toHaveBeenCalledWith(
      { passkeyCredentialJson: '{"id":"assertion"}' },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith("platform:audit-logs");
  });

  it("asks for the password without calling the API when neither is sent", async () => {
    await expect(submit({ password: "" })).resolves.toMatchObject({
      fieldErrors: { password: "Enter your password." },
      ok: false,
    });
    expect(mockReauthenticatePlatform).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});
