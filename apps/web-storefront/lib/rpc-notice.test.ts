import { Code, ConnectError } from "@publira/api-client/errors";
import { describe, expect, it } from "vitest";

import { rpcNotice } from "./rpc-notice";

describe("rpcNotice", () => {
  it("names the shared category of a classified failure", () => {
    expect(
      rpcNotice(new ConnectError("slow down", Code.ResourceExhausted), "failed")
    ).toBe("rate_limited");
  });

  it("falls back for a category the shared catalog does not word", () => {
    expect(
      rpcNotice(new ConnectError("refused", Code.FailedPrecondition), "failed")
    ).toBe("failed");
  });

  it("prefers the caller's override for a category", () => {
    expect(
      rpcNotice(
        new ConnectError("refused", Code.FailedPrecondition),
        "failed",
        {
          precondition: "refused",
        }
      )
    ).toBe("refused");
  });
});
