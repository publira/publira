import { Code, ConnectError } from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  mockAssertSameOrigin,
  mockBeginMyPasskeyConfirmation,
  mockRequirePublicSession,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockBeginMyPasskeyConfirmation: vi.fn(),
  mockRequirePublicSession: vi.fn(),
}));

vi.mock("#lib/auth", () => ({
  beginMyPasskeyConfirmation: mockBeginMyPasskeyConfirmation,
}));

vi.mock("#lib/auth-session", () => ({
  requirePublicSession: mockRequirePublicSession,
  withPublicSessionReauth: <Result>(
    _locale: string,
    _returnTo: string,
    run: () => Promise<Result>
  ) => run(),
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const accessToken = "session-token";

const form = (values: Record<string, string>): FormData => {
  const data = new FormData();

  for (const [name, value] of Object.entries({
    locale: "en",
    tenantId,
    ...values,
  })) {
    data.set(name, value);
  }

  return data;
};

const importConfirmationActions = () =>
  import("./passkey-confirmation-actions");

beforeEach(() => {
  vi.clearAllMocks();
  mockRequirePublicSession.mockResolvedValue(accessToken);
  mockBeginMyPasskeyConfirmation.mockResolvedValue({
    ok: true,
    optionsJson: '{"challenge":"abc"}',
  });
});

describe("beginPasskeyConfirmationAction", () => {
  it("answers the options, signing in again to the screen the form is on", async () => {
    mockBeginMyPasskeyConfirmation.mockResolvedValueOnce({
      ok: true,
      optionsJson: '{"challenge":"abc"}',
    });

    const { beginPasskeyConfirmationAction } =
      await importConfirmationActions();

    await expect(
      beginPasskeyConfirmationAction(form({ returnTo: "/settings/security" }))
    ).resolves.toEqual({
      message: "",
      ok: true,
      optionsJson: '{"challenge":"abc"}',
    });
    expect(mockAssertSameOrigin).toHaveBeenCalled();
    expect(mockRequirePublicSession).toHaveBeenCalledWith(
      "en",
      "/settings/security",
      tenantId
    );
    expect(mockBeginMyPasskeyConfirmation).toHaveBeenCalledWith(
      tenantId,
      accessToken
    );
  });

  it("says when the account holds no passkey", async () => {
    mockBeginMyPasskeyConfirmation.mockResolvedValueOnce({
      error: new ConnectError("none", Code.FailedPrecondition),
      ok: false,
    });

    const { beginPasskeyConfirmationAction } =
      await importConfirmationActions();

    await expect(
      beginPasskeyConfirmationAction(form({ returnTo: "/settings" }))
    ).resolves.toEqual({
      message: "No passkey is registered to your account. Confirm another way.",
      ok: false,
    });
  });

  describe("a request from another origin", () => {
    it("is refused before the session is read or the ceremony begins", async () => {
      mockAssertSameOrigin.mockRejectedValueOnce(
        new Error("cross-origin request")
      );

      const { beginPasskeyConfirmationAction } =
        await importConfirmationActions();

      await expect(
        beginPasskeyConfirmationAction(form({ returnTo: "/settings" }))
      ).rejects.toThrow("cross-origin request");
      expect(mockRequirePublicSession).not.toHaveBeenCalled();
      expect(mockBeginMyPasskeyConfirmation).not.toHaveBeenCalled();
    });
  });
});
