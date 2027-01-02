import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  beginPasskeyLoginAction,
  finishPasskeyLoginAction,
} from "./passkey-actions";

const {
  mockAssertSameOrigin,
  mockBegin,
  mockFinish,
  mockRedirect,
  mockWriteAdminSessionCookie,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockBegin: vi.fn(),
  mockFinish: vi.fn(),
  mockRedirect: vi.fn((path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  }),
  mockWriteAdminSessionCookie: vi.fn(),
}));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

vi.mock("#lib/locale", () => ({
  getAdminLocale: () => Promise.resolve("en"),
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/passkey-login", () => ({
  beginAdminPasskeyLogin: mockBegin,
  finishAdminPasskeyLogin: mockFinish,
}));

vi.mock("#lib/session-cookie", () => ({
  writeAdminSessionCookie: mockWriteAdminSessionCookie,
}));

const TENANT_ID = "0194f3c0-0000-7000-8000-000000000001";

const CREDENTIAL = '{"id":"credential-id"}';

const FAILED =
  "Could not sign in with this passkey. Try again, or sign in with your email address and password.";

const session = {
  accessToken: "session-token",
  expiresAt: Temporal.Instant.from("2026-10-01T00:00:00Z"),
};

const passkeyFormData = (fields: Record<string, string> = {}): FormData => {
  const formData = new FormData();
  formData.set("next", "/series");
  formData.set("tenant_id", TENANT_ID);

  for (const [name, value] of Object.entries(fields)) {
    formData.set(name, value);
  }

  return formData;
};

beforeEach(() => {
  mockAssertSameOrigin.mockReset();
  mockBegin.mockReset();
  mockFinish.mockReset();
  mockRedirect.mockClear();
  mockWriteAdminSessionCookie.mockReset();
});

describe("beginPasskeyLoginAction", () => {
  it("answers the options the browser asks the authenticator with", async () => {
    mockBegin.mockResolvedValueOnce({ ok: true, optionsJson: "{}" });

    await expect(beginPasskeyLoginAction(passkeyFormData())).resolves.toEqual({
      message: "",
      ok: true,
      optionsJson: "{}",
    });
    expect(mockBegin).toHaveBeenCalledWith(TENANT_ID, "en");
  });

  it("is refused before anything is begun when the request comes from another origin", async () => {
    mockAssertSameOrigin.mockRejectedValueOnce(new Error("cross-origin"));

    await expect(beginPasskeyLoginAction(passkeyFormData())).rejects.toThrow(
      "cross-origin"
    );
    expect(mockBegin).not.toHaveBeenCalled();
  });
});

describe("finishPasskeyLoginAction", () => {
  it("stores the session and goes on to where the sign-in was heading", async () => {
    mockFinish.mockResolvedValueOnce({ ok: true, session });

    await expect(
      finishPasskeyLoginAction(passkeyFormData({ credential: CREDENTIAL }))
    ).rejects.toThrow("NEXT_REDIRECT:/series");
    expect(mockFinish).toHaveBeenCalledWith(TENANT_ID, CREDENTIAL, "en");
    expect(mockWriteAdminSessionCookie).toHaveBeenCalledWith(
      TENANT_ID,
      session
    );
  });

  it("goes nowhere off the console", async () => {
    mockFinish.mockResolvedValueOnce({ ok: true, session });

    await expect(
      finishPasskeyLoginAction(
        passkeyFormData({
          credential: CREDENTIAL,
          next: "https://evil.example",
        })
      )
    ).rejects.toThrow("NEXT_REDIRECT:/");
    expect(mockRedirect).toHaveBeenCalledWith("/");
  });

  it("answers why the API refused the passkey, and stores nothing", async () => {
    mockFinish.mockResolvedValueOnce({ message: FAILED, ok: false });

    await expect(
      finishPasskeyLoginAction(passkeyFormData({ credential: CREDENTIAL }))
    ).resolves.toEqual({ message: FAILED, ok: false });
    expect(mockWriteAdminSessionCookie).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("refuses a submission without an assertion before it reaches the API", async () => {
    await expect(finishPasskeyLoginAction(passkeyFormData())).resolves.toEqual({
      message: FAILED,
      ok: false,
    });
    expect(mockFinish).not.toHaveBeenCalled();
  });

  it("reports a session it could not store", async () => {
    const log = vi.spyOn(console, "error").mockReturnValue();
    mockFinish.mockResolvedValueOnce({ ok: true, session });
    mockWriteAdminSessionCookie.mockRejectedValueOnce(new Error("no key"));

    await expect(
      finishPasskeyLoginAction(passkeyFormData({ credential: CREDENTIAL }))
    ).resolves.toEqual({
      message: "Could not sign you in. Please try again later.",
      ok: false,
    });
    expect(log).toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it("is refused before the assertion is sent when the request comes from another origin", async () => {
    mockAssertSameOrigin.mockRejectedValueOnce(new Error("cross-origin"));

    await expect(
      finishPasskeyLoginAction(passkeyFormData({ credential: CREDENTIAL }))
    ).rejects.toThrow("cross-origin");
    expect(mockFinish).not.toHaveBeenCalled();
  });
});
