import { Code, ConnectError } from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { apiClient, buildSessionHeaders } from "./api-client";
import {
  beginMyPasskeyConfirmation,
  beginMyPasskeyRegistration,
  deleteMyPasskey,
  finishMyPasskeyRegistration,
  linkMyIdentity,
  renameMyPasskey,
  unlinkMyIdentity,
} from "./auth";
import { openMyDataExport, requestMyDataExport } from "./data-export";
import {
  confirmMyMfaEnrollment,
  disableMyMfa,
  regenerateMyMfaRecoveryCodes,
  startMyMfaEnrollment,
} from "./mfa";

vi.mock("./session", () => ({
  resolveAccessToken: () => Promise.resolve(""),
}));

const TENANT_ID = "11111111-1111-4111-8111-111111111111";
const PASSWORD = { password: "current-pass" };

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("buildSessionHeaders", () => {
  it("carries the session's token", () => {
    expect(buildSessionHeaders("session-token")).toEqual({
      headers: { Authorization: "Bearer session-token" },
    });
  });

  it("refuses an empty token as the API refuses a missing session", () => {
    expect(() => buildSessionHeaders("")).toThrow(
      new ConnectError("no session", Code.Unauthenticated)
    );
  });
});

describe("account functions without a session", () => {
  it.each([
    [
      "unlinkMyIdentity",
      "unlinkIdentity",
      () => unlinkMyIdentity(TENANT_ID, "google", PASSWORD, ""),
    ],
    [
      "linkMyIdentity",
      "linkIdentity",
      () =>
        linkMyIdentity(
          TENANT_ID,
          {
            authorizationCode: "",
            idToken: "id-token",
            nonce: "nonce",
            provider: "google",
            redirectUri: "",
          },
          ""
        ),
    ],
    [
      "beginMyPasskeyRegistration",
      "beginPasskeyRegistration",
      () => beginMyPasskeyRegistration(TENANT_ID, PASSWORD, ""),
    ],
    [
      "finishMyPasskeyRegistration",
      "finishPasskeyRegistration",
      () => finishMyPasskeyRegistration(TENANT_ID, "{}", ""),
    ],
    [
      "renameMyPasskey",
      "renamePasskey",
      () => renameMyPasskey(TENANT_ID, "PSKY0001", "Laptop", ""),
    ],
    [
      "deleteMyPasskey",
      "deletePasskey",
      () => deleteMyPasskey(TENANT_ID, "PSKY0001", PASSWORD, ""),
    ],
    [
      "beginMyPasskeyConfirmation",
      "beginPasskeyConfirmation",
      () => beginMyPasskeyConfirmation(TENANT_ID, ""),
    ],
    [
      "startMyMfaEnrollment",
      "startMfaEnrollment",
      () => startMyMfaEnrollment(TENANT_ID, ""),
    ],
    [
      "confirmMyMfaEnrollment",
      "confirmMfaEnrollment",
      () => confirmMyMfaEnrollment(TENANT_ID, "123456", ""),
    ],
    [
      "regenerateMyMfaRecoveryCodes",
      "regenerateMfaRecoveryCodes",
      () => regenerateMyMfaRecoveryCodes(TENANT_ID, "123456", ""),
    ],
    [
      "disableMyMfa",
      "disableMfa",
      () => disableMyMfa(TENANT_ID, "123456", PASSWORD, ""),
    ],
    [
      "requestMyDataExport",
      "requestMyDataExport",
      () => requestMyDataExport(TENANT_ID, ""),
    ],
    [
      "openMyDataExport",
      "downloadMyDataExport",
      () => openMyDataExport(TENANT_ID, ""),
    ],
  ] as const)(
    "%s sends no RPC and throws for the caller's reauthentication",
    async (_name, rpc, call) => {
      const send = vi.spyOn(apiClient.auth, rpc);

      await expect(call()).rejects.toMatchObject({
        code: Code.Unauthenticated,
      });
      expect(send).not.toHaveBeenCalled();
    }
  );
});
