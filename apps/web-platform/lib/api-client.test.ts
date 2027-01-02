import { Code, ConnectError } from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  apiClient,
  buildSessionHeaders,
  buildStepUpHeaders,
} from "./api-client";
import {
  confirmPlatformMfaEnrollment,
  disablePlatformMfa,
  regeneratePlatformMfaRecoveryCodes,
  startPlatformMfaEnrollment,
} from "./mfa";

vi.mock("./session", () => ({
  resolveAccessToken: () => Promise.resolve(""),
}));

const NO_SESSION = new ConnectError("no session", Code.Unauthenticated);

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("session call options", () => {
  it("carries the session's token, and the step-up token beside it", () => {
    expect(buildSessionHeaders("session-token")).toEqual({
      headers: { Authorization: "Bearer session-token" },
    });
    expect(buildStepUpHeaders("session-token", "step-up-token")).toEqual({
      headers: {
        Authorization: "Bearer session-token",
        "Publira-Step-Up": "step-up-token",
      },
    });
    expect(buildStepUpHeaders("session-token", "")).toEqual({
      headers: { Authorization: "Bearer session-token" },
    });
  });

  it("refuses an empty token as the API refuses a missing session", () => {
    expect(() => buildSessionHeaders("")).toThrow(NO_SESSION);
    expect(() => buildStepUpHeaders("", "step-up-token")).toThrow(NO_SESSION);
  });
});

describe("multi-factor authentication functions without a session", () => {
  it.each([
    [
      "startPlatformMfaEnrollment",
      "startMfaEnrollment",
      () => startPlatformMfaEnrollment("", "en"),
    ],
    [
      "confirmPlatformMfaEnrollment",
      "confirmMfaEnrollment",
      () => confirmPlatformMfaEnrollment("", "123456", "en"),
    ],
    [
      "disablePlatformMfa",
      "disableMfa",
      () => disablePlatformMfa("123456", "en"),
    ],
    [
      "regeneratePlatformMfaRecoveryCodes",
      "regenerateMfaRecoveryCodes",
      () => regeneratePlatformMfaRecoveryCodes({ code: "123456" }, "en"),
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
