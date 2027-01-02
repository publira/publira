import {
  Code,
  ConnectError,
  ErrorInfoSchema,
  RPC_ERROR_REASON,
} from "@publira/api-client/errors";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  beginAdminPasskeyLogin,
  finishAdminPasskeyLogin,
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
  withClientAddressHeaders: () => Promise.resolve(CLIENT_ADDRESS_OPTIONS),
}));

const TENANT_ID = "TENANT001";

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

describe("beginAdminPasskeyLogin", () => {
  it("answers the options, asked for from the operator's address", async () => {
    mockBeginPasskeyLogin.mockResolvedValueOnce({
      requestOptionsJson: '{"challenge":"abc"}',
    });

    await expect(beginAdminPasskeyLogin(TENANT_ID, "en")).resolves.toEqual({
      ok: true,
      optionsJson: '{"challenge":"abc"}',
    });
    expect(mockBeginPasskeyLogin).toHaveBeenCalledWith(
      { tenant: { tenantId: TENANT_ID } },
      CLIENT_ADDRESS_OPTIONS
    );
  });

  it("says the password sign-in is off, which takes the passkey's with it", async () => {
    mockBeginPasskeyLogin.mockRejectedValueOnce(
      refusal(Code.FailedPrecondition, RPC_ERROR_REASON.passwordSignInDisabled)
    );

    await expect(beginAdminPasskeyLogin(TENANT_ID, "en")).resolves.toEqual({
      message:
        "Password sign-in to this console is off. Reload the screen and continue with Google or Microsoft.",
      ok: false,
    });
  });

  it("points to the password on a server of the previous release, which has no such RPC", async () => {
    mockBeginPasskeyLogin.mockRejectedValueOnce(
      new ConnectError("unknown method", Code.Unimplemented)
    );

    await expect(beginAdminPasskeyLogin(TENANT_ID, "en")).resolves.toEqual({
      message: FAILED,
      ok: false,
    });
  });

  it("lets a failure it cannot explain through", async () => {
    const failure = new ConnectError("broken", Code.Internal);
    mockBeginPasskeyLogin.mockRejectedValueOnce(failure);

    await expect(beginAdminPasskeyLogin(TENANT_ID, "en")).rejects.toBe(failure);
  });
});

describe("finishAdminPasskeyLogin", () => {
  it("answers the session the API issued", async () => {
    mockFinishPasskeyLogin.mockResolvedValueOnce({
      accessToken: {
        expiresAt: "2026-10-01T00:00:00Z",
        token: "session-token",
      },
    });

    await expect(
      finishAdminPasskeyLogin(TENANT_ID, CREDENTIAL, "en")
    ).resolves.toEqual({
      ok: true,
      session: {
        accessToken: "session-token",
        expiresAt: Temporal.Instant.from("2026-10-01T00:00:00Z"),
      },
    });
    expect(mockFinishPasskeyLogin).toHaveBeenCalledWith(
      { credentialJson: CREDENTIAL, tenant: { tenantId: TENANT_ID } },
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

    await expect(
      finishAdminPasskeyLogin(TENANT_ID, CREDENTIAL, "en")
    ).resolves.toEqual({ message, ok: false });
  });

  it("refuses an answer without a session", async () => {
    mockFinishPasskeyLogin.mockResolvedValueOnce({ accessToken: {} });

    await expect(
      finishAdminPasskeyLogin(TENANT_ID, CREDENTIAL, "en")
    ).resolves.toEqual({
      message: "Could not sign you in. Please try again later.",
      ok: false,
    });
  });
});
