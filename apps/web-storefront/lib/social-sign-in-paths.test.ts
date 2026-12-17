import {
  Code,
  ConnectError,
  ErrorInfoSchema,
  RPC_ERROR_REASON,
} from "@publira/api-client/errors";
import { describe, expect, it } from "vitest";

import { signInRefusalNotice } from "./social-sign-in-paths";

const refusal = (code: Code, reason?: string) =>
  new ConnectError(
    "refused",
    code,
    undefined,
    reason
      ? [{ desc: ErrorInfoSchema, value: { domain: "publira", reason } }]
      : undefined
  );

describe("signInRefusalNotice", () => {
  it("says a suspended account is suspended", () => {
    expect(
      signInRefusalNotice(
        refusal(Code.FailedPrecondition, RPC_ERROR_REASON.accountSuspended)
      )
    ).toBe("account_suspended");
  });

  it("reads a refusal without a reason, as a server that predates it sends for a suspended account, as a refused provider", () => {
    expect(signInRefusalNotice(refusal(Code.FailedPrecondition))).toBe(
      "social_refused"
    );
  });

  it("reads another reason's refusal as a refused provider", () => {
    expect(
      signInRefusalNotice(
        refusal(
          Code.FailedPrecondition,
          RPC_ERROR_REASON.identityLinkedToAnotherAccount
        )
      )
    ).toBe("social_refused");
  });

  it("does not take the reason on another code as a suspension", () => {
    expect(
      signInRefusalNotice(
        refusal(Code.PermissionDenied, RPC_ERROR_REASON.accountSuspended)
      )
    ).toBe("forbidden");
  });

  it("says the sign-in failed for a token the API cannot verify", () => {
    expect(signInRefusalNotice(refusal(Code.Unauthenticated))).toBe(
      "social_failed"
    );
  });
});
