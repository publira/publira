import { Code, ConnectError } from "@publira/api-client/errors";
import { describe, expect, it } from "vitest";

import { getMessagesFor } from "./messages";
import { RPC_NOTICES, rpcNotice, rpcNoticeMessage } from "./rpc-notice";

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

describe("rpcNoticeMessage", () => {
  it("words every shared category", async () => {
    const t = await getMessagesFor("en");

    for (const notice of RPC_NOTICES) {
      expect(rpcNoticeMessage(t, notice), notice).toMatch(/\S/u);
    }
  });
});
