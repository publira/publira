import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockAssertSameOrigin, mockRequirePublicSession, mockSendToProvider } =
  vi.hoisted(() => ({
    mockAssertSameOrigin: vi.fn(),
    mockRequirePublicSession: vi.fn(),
    mockSendToProvider: vi.fn(),
  }));

vi.mock("./auth-session", () => ({
  requirePublicSession: mockRequirePublicSession,
}));

vi.mock("./csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("./social-sign-in-start", () => ({
  sendToProvider: mockSendToProvider,
}));

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const form = (values: Record<string, string> = {}): FormData => {
  const data = new FormData();

  for (const [name, value] of Object.entries({
    intent: "login",
    locale: "en",
    provider: "google",
    returnTo: "/series/SERIES01",
    tenantId,
    ...values,
  })) {
    data.set(name, value);
  }

  return data;
};

beforeEach(() => {
  vi.clearAllMocks();
  mockRequirePublicSession.mockResolvedValue("session-token");
  mockSendToProvider.mockResolvedValue(undefined);
});

describe("startSocialSignInAction", () => {
  it("sends a reader signing in to the provider without asking for a session", async () => {
    const { startSocialSignInAction } =
      await import("./social-sign-in-actions");

    await startSocialSignInAction(form());

    expect(mockRequirePublicSession).not.toHaveBeenCalled();
    expect(mockSendToProvider).toHaveBeenCalledWith({
      intent: "login",
      locale: "en",
      provider: "google",
      returnTo: "/series/SERIES01",
      tenantId,
    });
  });

  it("carries the session a deletion confirms to the provider", async () => {
    const { startSocialSignInAction } =
      await import("./social-sign-in-actions");

    await startSocialSignInAction(
      form({ intent: "delete", provider: "apple", returnTo: "/settings" })
    );

    expect(mockRequirePublicSession).toHaveBeenCalledWith(
      "en",
      "/settings",
      tenantId
    );
    expect(mockSendToProvider).toHaveBeenCalledWith({
      accessToken: "session-token",
      intent: "delete",
      locale: "en",
      provider: "apple",
      returnTo: "/settings",
      tenantId,
    });
  });

  it("sends a reader confirming a deletion without a session to sign in before they leave the site", async () => {
    mockRequirePublicSession.mockRejectedValueOnce(
      new Error("NEXT_REDIRECT:/en/login?returnTo=/settings")
    );

    const { startSocialSignInAction } =
      await import("./social-sign-in-actions");

    await expect(
      startSocialSignInAction(form({ intent: "delete" }))
    ).rejects.toThrow("NEXT_REDIRECT:/en/login?returnTo=/settings");
    expect(mockSendToProvider).not.toHaveBeenCalled();
  });

  it.each<[string, Record<string, string>]>([
    ["an intent this form does not offer", { intent: "email_change" }],
    ["a provider the site does not sign in with", { provider: "github" }],
    ["a locale this site does not serve", { locale: "de" }],
    ["a tenant id that is not one", { tenantId: "not-a-tenant" }],
  ])("throws on %s, since every field is hidden", async (_label, override) => {
    const { startSocialSignInAction } =
      await import("./social-sign-in-actions");

    await expect(startSocialSignInAction(form(override))).rejects.toThrow(
      "the sign-in form was tampered with"
    );
    expect(mockRequirePublicSession).not.toHaveBeenCalled();
    expect(mockSendToProvider).not.toHaveBeenCalled();
  });
});

describe("a request from another origin", () => {
  it.each(["login", "delete"])(
    "is refused for the %s intent before the reader is sent anywhere",
    async (intent) => {
      mockAssertSameOrigin.mockRejectedValueOnce(
        new Error("cross-origin request")
      );

      const { startSocialSignInAction } =
        await import("./social-sign-in-actions");

      await expect(startSocialSignInAction(form({ intent }))).rejects.toThrow(
        "cross-origin request"
      );
      expect(mockRequirePublicSession).not.toHaveBeenCalled();
      expect(mockSendToProvider).not.toHaveBeenCalled();
    }
  );
});
