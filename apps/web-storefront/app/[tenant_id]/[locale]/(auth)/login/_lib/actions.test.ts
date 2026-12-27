import { beforeEach, describe, expect, it, vi } from "vitest";

import { getMessagesFor } from "#lib/messages";

const {
  mockAssertSameOrigin,
  mockBeginPasskeyLoginPublic,
  mockFinishPasskeyLoginPublic,
  mockLoginPublic,
  mockReadLoginDeviceToken,
  mockRedirect,
  mockWriteLoginDeviceCookie,
  mockWriteMfaChallenge,
  mockWritePublicSessionCookie,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockBeginPasskeyLoginPublic: vi.fn(),
  mockFinishPasskeyLoginPublic: vi.fn(),
  mockLoginPublic: vi.fn(),
  mockReadLoginDeviceToken: vi.fn(),
  mockRedirect: vi.fn((path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  }),
  mockWriteLoginDeviceCookie: vi.fn(),
  mockWriteMfaChallenge: vi.fn(),
  mockWritePublicSessionCookie: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: mockRedirect,
}));

vi.mock("#lib/auth", () => ({
  beginPasskeyLoginPublic: mockBeginPasskeyLoginPublic,
  finishPasskeyLoginPublic: mockFinishPasskeyLoginPublic,
  loginPublic: mockLoginPublic,
}));

vi.mock("#lib/session-cookie", () => ({
  writePublicSessionCookie: mockWritePublicSessionCookie,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/login-device-cookie", () => ({
  readLoginDeviceToken: mockReadLoginDeviceToken,
  writeLoginDeviceCookie: mockWriteLoginDeviceCookie,
}));

vi.mock("#lib/mfa-challenge", () => ({
  MFA_CHALLENGE_PATH: "/login/two-step",
  writeMfaChallenge: mockWriteMfaChallenge,
}));

vi.mock("#lib/tenant", () => ({
  getTenantDefaultLocale: () => "en",
}));

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const device = {
  expiresAt: Temporal.Instant.from("2030-03-31T00:00:00Z"),
  token: "device-new",
};

const loginFormData = (): FormData => {
  const data = new FormData();
  data.set("email", "reader@example.com");
  data.set("locale", "en");
  data.set("password", "a-password");
  data.set("returnTo", "/my");
  data.set("tenantId", tenantId);

  return data;
};

/** The notice the action sent the reader back to the sign-in page with. */
const redirectedNotice = async (): Promise<string | null> => {
  const { loginAction } = await import("./actions");

  try {
    await loginAction(loginFormData());
  } catch (error) {
    const path = error instanceof Error ? error.message : "";

    return new URL(
      path.replace("NEXT_REDIRECT:", ""),
      "https://reader.example"
    ).searchParams.get("notice");
  }

  return null;
};

describe("loginAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    mockReadLoginDeviceToken.mockResolvedValue("device-old");
  });

  it("writes the session and returns the reader to where they were", async () => {
    const session = { accessToken: "tok", expiresAt: "2030-01-01" };
    mockLoginPublic.mockResolvedValueOnce({ ok: true, device, session });

    const { loginAction } = await import("./actions");

    await expect(loginAction(loginFormData())).rejects.toThrow(
      "NEXT_REDIRECT:/my"
    );
    expect(mockWritePublicSessionCookie).toHaveBeenCalledWith(
      session,
      tenantId
    );
  });

  it("presents the browser's device token and keeps the device the sign-in was issued", async () => {
    mockLoginPublic.mockResolvedValueOnce({
      device,
      ok: true,
      session: { accessToken: "tok", expiresAt: "2030-01-01" },
    });

    const { loginAction } = await import("./actions");

    await expect(loginAction(loginFormData())).rejects.toThrow(
      "NEXT_REDIRECT:/my"
    );
    expect(mockLoginPublic).toHaveBeenCalledWith(
      "reader@example.com",
      "a-password",
      tenantId,
      "device-old"
    );
    expect(mockWriteLoginDeviceCookie).toHaveBeenCalledWith(device);
  });

  it("keeps the challenge of an account with an authenticator and asks for its code", async () => {
    mockLoginPublic.mockResolvedValueOnce({
      device,
      mfaChallenge: { expiresAt: "2030-01-01T00:05:00Z", token: "chl" },
      ok: true,
    });

    const { loginAction } = await import("./actions");

    await expect(loginAction(loginFormData())).rejects.toThrow(
      "NEXT_REDIRECT:/login/two-step"
    );
    expect(mockWriteMfaChallenge).toHaveBeenCalledWith({
      challengeToken: "chl",
      expiresAt: "2030-01-01T00:05:00Z",
      locale: "en",
      returnTo: "/my",
      tenantId,
    });
    expect(mockWritePublicSessionCookie).not.toHaveBeenCalled();
    // The password was right, so the device is kept all the same.
    expect(mockWriteLoginDeviceCookie).toHaveBeenCalledWith(device);
  });

  it("says the email address or password is incorrect when the credentials are refused", async () => {
    mockLoginPublic.mockResolvedValueOnce({
      ok: false,
      refusal: "credentials",
    });
    await expect(redirectedNotice()).resolves.toBe("login_failed");
    expect(mockWritePublicSessionCookie).not.toHaveBeenCalled();
    expect(mockWriteLoginDeviceCookie).not.toHaveBeenCalled();
  });

  it("says the account is suspended, not that the password is wrong, when a suspended account is refused", async () => {
    mockLoginPublic.mockResolvedValueOnce({
      ok: false,
      refusal: "suspended",
    });
    await expect(redirectedNotice()).resolves.toBe("account_suspended");
    expect(mockWritePublicSessionCookie).not.toHaveBeenCalled();
    expect(mockWriteLoginDeviceCookie).not.toHaveBeenCalled();
  });

  it("asks the reader to wait, not to check their password, after too many attempts", async () => {
    mockLoginPublic.mockResolvedValueOnce({
      ok: false,
      refusal: "rate-limited",
    });
    await expect(redirectedNotice()).resolves.toBe("rate_limited");
    expect(mockWritePublicSessionCookie).not.toHaveBeenCalled();
  });

  it("sends a form with a malformed tenant ID back to the sign-in page in its language", async () => {
    const data = loginFormData();
    data.set("tenantId", "not-a-tenant");

    const { loginAction } = await import("./actions");

    await expect(loginAction(data)).rejects.toThrow(
      "NEXT_REDIRECT:/en/login?notice=login_failed&returnTo=%2Fmy"
    );
    expect(mockLoginPublic).not.toHaveBeenCalled();
  });

  it("sends a form that names no tenant back to the sign-in page in its language", async () => {
    const data = loginFormData();
    data.delete("tenantId");

    const { loginAction } = await import("./actions");

    await expect(loginAction(data)).rejects.toThrow(
      "NEXT_REDIRECT:/en/login?notice=login_failed&returnTo=%2Fmy"
    );
    expect(mockLoginPublic).not.toHaveBeenCalled();
    expect(mockWriteLoginDeviceCookie).not.toHaveBeenCalled();
    expect(mockWritePublicSessionCookie).not.toHaveBeenCalled();
  });

  it.each([
    ["the page the reader was heading to", "/my", "%2Fmy"],
    [
      "the home page in place of another site",
      "https://evil.example/my",
      "%2F",
    ],
  ])(
    "sends a malformed email address back to the sign-in page, keeping %s",
    async (_case, returnTo, keptReturnTo) => {
      const data = loginFormData();
      data.set("email", "not-an-email");
      data.set("returnTo", returnTo);

      const { loginAction } = await import("./actions");

      await expect(loginAction(data)).rejects.toThrow(
        new Error(
          `NEXT_REDIRECT:/login?notice=login_failed&returnTo=${keptReturnTo}`
        )
      );
      expect(mockLoginPublic).not.toHaveBeenCalled();
      expect(mockWriteLoginDeviceCookie).not.toHaveBeenCalled();
      expect(mockWritePublicSessionCookie).not.toHaveBeenCalled();
    }
  );
});

const passkeyFormData = (credential = '{"id":"cred"}'): FormData => {
  const data = new FormData();
  data.set("credential", credential);
  data.set("locale", "en");
  data.set("returnTo", "/my");
  data.set("tenantId", tenantId);

  return data;
};

describe("beginPasskeyLoginAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("answers the options the API began the sign-in with", async () => {
    mockBeginPasskeyLoginPublic.mockResolvedValueOnce({
      ok: true,
      optionsJson: '{"challenge":"abc"}',
    });

    const { beginPasskeyLoginAction } = await import("./actions");

    await expect(beginPasskeyLoginAction(passkeyFormData(""))).resolves.toEqual(
      { message: "", ok: true, optionsJson: '{"challenge":"abc"}' }
    );
    expect(mockAssertSameOrigin).toHaveBeenCalled();
    expect(mockBeginPasskeyLoginPublic).toHaveBeenCalledWith(tenantId);
  });

  it("asks the reader to wait after too many attempts", async () => {
    mockBeginPasskeyLoginPublic.mockResolvedValueOnce({
      ok: false,
      refusal: "rate-limited",
    });
    const t = await getMessagesFor("en");

    const { beginPasskeyLoginAction } = await import("./actions");

    await expect(beginPasskeyLoginAction(passkeyFormData(""))).resolves.toEqual(
      { message: t("errors.rpc.rate-limited"), ok: false }
    );
  });

  it("begins nothing for a form that names no tenant", async () => {
    const data = passkeyFormData("");
    data.set("tenantId", "not-a-tenant");
    const t = await getMessagesFor("en");

    const { beginPasskeyLoginAction } = await import("./actions");

    await expect(beginPasskeyLoginAction(data)).resolves.toEqual({
      message: t("storefront.auth.errors.passkey_failed"),
      ok: false,
    });
    expect(mockBeginPasskeyLoginPublic).not.toHaveBeenCalled();
  });
});

describe("finishPasskeyLoginAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it("writes the session and returns the reader to where they were", async () => {
    const session = { accessToken: "tok", expiresAt: "2030-01-01" };
    mockFinishPasskeyLoginPublic.mockResolvedValueOnce({ ok: true, session });

    const { finishPasskeyLoginAction } = await import("./actions");

    await expect(finishPasskeyLoginAction(passkeyFormData())).rejects.toThrow(
      "NEXT_REDIRECT:/my"
    );
    expect(mockAssertSameOrigin).toHaveBeenCalled();
    expect(mockFinishPasskeyLoginPublic).toHaveBeenCalledWith(
      tenantId,
      '{"id":"cred"}'
    );
    expect(mockWritePublicSessionCookie).toHaveBeenCalledWith(
      session,
      tenantId
    );
  });

  it("returns to the form with a message when the passkey is refused", async () => {
    mockFinishPasskeyLoginPublic.mockResolvedValueOnce({
      ok: false,
      refusal: "refused",
    });
    const t = await getMessagesFor("en");

    const { finishPasskeyLoginAction } = await import("./actions");

    await expect(finishPasskeyLoginAction(passkeyFormData())).resolves.toEqual({
      message: t("storefront.auth.errors.passkey_failed"),
      ok: false,
    });
    expect(mockWritePublicSessionCookie).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("sends a suspended account to the sign-in page's suspension notice", async () => {
    mockFinishPasskeyLoginPublic.mockResolvedValueOnce({
      ok: false,
      refusal: "suspended",
    });

    const { finishPasskeyLoginAction } = await import("./actions");

    await expect(finishPasskeyLoginAction(passkeyFormData())).rejects.toThrow(
      "NEXT_REDIRECT:/login?notice=account_suspended&returnTo=%2Fmy"
    );
    expect(mockWritePublicSessionCookie).not.toHaveBeenCalled();
  });

  it("finishes nothing for a submission without an assertion", async () => {
    const t = await getMessagesFor("en");

    const { finishPasskeyLoginAction } = await import("./actions");

    await expect(
      finishPasskeyLoginAction(passkeyFormData(""))
    ).resolves.toEqual({
      message: t("storefront.auth.errors.passkey_failed"),
      ok: false,
    });
    expect(mockFinishPasskeyLoginPublic).not.toHaveBeenCalled();
  });
});

describe("a request from another origin", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
  });

  it.each([
    [
      "loginAction",
      async () => {
        const { loginAction } = await import("./actions");
        await loginAction(loginFormData());
      },
    ],
    [
      "beginPasskeyLoginAction",
      async () => {
        const { beginPasskeyLoginAction } = await import("./actions");
        await beginPasskeyLoginAction(passkeyFormData(""));
      },
    ],
    [
      "finishPasskeyLoginAction",
      async () => {
        const { finishPasskeyLoginAction } = await import("./actions");
        await finishPasskeyLoginAction(passkeyFormData());
      },
    ],
  ])("%s is refused before anything is sent", async (_name, run) => {
    mockAssertSameOrigin.mockRejectedValueOnce(
      new Error("cross-origin request")
    );

    await expect(run()).rejects.toThrow("cross-origin request");

    expect(mockLoginPublic).not.toHaveBeenCalled();
    expect(mockReadLoginDeviceToken).not.toHaveBeenCalled();
    expect(mockBeginPasskeyLoginPublic).not.toHaveBeenCalled();
    expect(mockFinishPasskeyLoginPublic).not.toHaveBeenCalled();
    expect(mockWriteLoginDeviceCookie).not.toHaveBeenCalled();
    expect(mockWriteMfaChallenge).not.toHaveBeenCalled();
    expect(mockWritePublicSessionCookie).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});
