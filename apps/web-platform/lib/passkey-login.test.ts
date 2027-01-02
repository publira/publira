import {
  Code,
  ConnectError,
  ErrorInfoSchema,
  RPC_ERROR_REASON,
} from "@publira/api-client/errors";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  beginPlatformPasskeyLogin,
  finishPlatformPasskeyLogin,
} from "./passkey-login";

const {
  CLIENT_ADDRESS_OPTIONS,
  mockBeginPasskeyLogin,
  mockFinishPasskeyLogin,
} = vi.hoisted(() => ({
  CLIENT_ADDRESS_OPTIONS: { headers: { Forwarded: "for=203.0.113.7" } },
  mockBeginPasskeyLogin: vi.fn(),
  mockFinishPasskeyLogin: vi.fn(),
}));

vi.mock("./api-client", () => ({
  apiClient: {
    auth: {
      beginPasskeyLogin: mockBeginPasskeyLogin,
      finishPasskeyLogin: mockFinishPasskeyLogin,
    },
  },
  buildClientAddressHeaders: () => Promise.resolve(CLIENT_ADDRESS_OPTIONS),
}));

const CREDENTIAL = '{"id":"credential-id"}';

const FAILED =
  "Could not sign in with this passkey. Try again, or sign in with your email address and password.";

const refusal = (code: Code, reason: string) =>
  new ConnectError("refused", code, undefined, [
    { desc: ErrorInfoSchema, value: { domain: "publira", reason } },
  ]);

afterEach(() => {
  vi.resetAllMocks();
});

describe("beginPlatformPasskeyLogin", () => {
  it("answers the options, asked for from the operator's address", async () => {
    mockBeginPasskeyLogin.mockResolvedValueOnce({
      requestOptionsJson: '{"challenge":"abc"}',
    });

    await expect(beginPlatformPasskeyLogin("en")).resolves.toEqual({
      ok: true,
      optionsJson: '{"challenge":"abc"}',
    });
    expect(mockBeginPasskeyLogin).toHaveBeenCalledWith(
      {},
      CLIENT_ADDRESS_OPTIONS
    );
  });

  it("says the password sign-in is off, which takes the passkey's with it", async () => {
    mockBeginPasskeyLogin.mockRejectedValueOnce(
      refusal(Code.FailedPrecondition, RPC_ERROR_REASON.passwordSignInDisabled)
    );

    await expect(beginPlatformPasskeyLogin("en")).resolves.toEqual({
      message:
        "Password sign-in to this console is off. Reload the screen and continue with Google or Microsoft.",
      ok: false,
    });
  });

  it.each([
    [
      "the previous release, which has no such RPC",
      new ConnectError("unknown method", Code.Unimplemented),
    ],
    [
      "an install that gives passkeys no address to bind to",
      refusal(Code.FailedPrecondition, RPC_ERROR_REASON.passkeysNotConfigured),
    ],
  ])("points to the password on a server of %s", async (_case, cause) => {
    mockBeginPasskeyLogin.mockRejectedValueOnce(cause);

    await expect(beginPlatformPasskeyLogin("en")).resolves.toEqual({
      message:
        "Passkeys cannot be used to sign in to this console. Sign in with your email address and password.",
      ok: false,
    });
  });

  it("lets a failure it cannot explain through", async () => {
    const failure = new ConnectError("broken", Code.Internal);
    mockBeginPasskeyLogin.mockRejectedValueOnce(failure);

    await expect(beginPlatformPasskeyLogin("en")).rejects.toBe(failure);
  });
});

describe("finishPlatformPasskeyLogin", () => {
  it("answers the session the API issued", async () => {
    mockFinishPasskeyLogin.mockResolvedValueOnce({
      accessToken: {
        expiresAt: "2026-10-01T00:00:00Z",
        token: "session-token",
      },
    });

    await expect(finishPlatformPasskeyLogin(CREDENTIAL, "en")).resolves.toEqual(
      {
        ok: true,
        session: {
          accessToken: "session-token",
          expiresAt: Temporal.Instant.from("2026-10-01T00:00:00Z"),
        },
      }
    );
    expect(mockFinishPasskeyLogin).toHaveBeenCalledWith(
      { credentialJson: CREDENTIAL },
      CLIENT_ADDRESS_OPTIONS
    );
  });

  it.each([
    [
      "a passkey that does not sign in alone yet",
      refusal(
        Code.FailedPrecondition,
        RPC_ERROR_REASON.passkeySignInNotEnabled
      ),
      "This passkey cannot sign you in on its own yet. Sign in with your email address and password, then use this passkey when you are asked for it. From then on, it signs you in on its own.",
    ],
    [
      "a passkey the console does not accept",
      refusal(Code.Unauthenticated, RPC_ERROR_REASON.mfaPasskeyRefused),
      FAILED,
    ],
    [
      "a locked account",
      refusal(Code.ResourceExhausted, RPC_ERROR_REASON.mfaLocked),
      "Too many failed attempts. Wait a while before trying again.",
    ],
    [
      "an origin that failed too often",
      new ConnectError("slow down", Code.ResourceExhausted),
      "Too many requests in a short time. Please wait a moment and try again.",
    ],
  ])("words the refusal of %s", async (_case, cause, message) => {
    mockFinishPasskeyLogin.mockRejectedValueOnce(cause);

    await expect(finishPlatformPasskeyLogin(CREDENTIAL, "en")).resolves.toEqual(
      { message, ok: false }
    );
  });

  it("refuses an answer without a session", async () => {
    mockFinishPasskeyLogin.mockResolvedValueOnce({ accessToken: {} });

    await expect(finishPlatformPasskeyLogin(CREDENTIAL, "en")).resolves.toEqual(
      {
        message: "Could not sign you in. Please try again later.",
        ok: false,
      }
    );
  });
});
