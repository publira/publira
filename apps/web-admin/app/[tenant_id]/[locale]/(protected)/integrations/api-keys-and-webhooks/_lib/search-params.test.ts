import { describe, expect, it } from "vitest";

import {
  apiKeyPageHrefs,
  deliveryListQuery,
  deliveryPageHrefs,
  parseApiKeysAndWebhooksSearchParams,
} from "./search-params";

describe("parseApiKeysAndWebhooksSearchParams", () => {
  it("reads the status and each list's page", () => {
    expect(
      parseApiKeysAndWebhooksSearchParams({
        keys_token: " keys ",
        status: "dead",
        token: " abc ",
      })
    ).toEqual({ keysToken: "keys", status: "dead", token: "abc" });
  });

  it("falls back to the first page of keys on a repeated parameter", () => {
    expect(
      parseApiKeysAndWebhooksSearchParams({ keys_token: ["a", "b"] }).keysToken
    ).toBe("");
  });

  it.each([
    ["an unknown status", { status: "delivered" }],
    ["a repeated status", { status: ["failed", "dead"] }],
    ["no status", {}],
  ])("lists every delivery for %s", (_label, input) => {
    expect(parseApiKeysAndWebhooksSearchParams(input).status).toBe("");
  });
});

describe("deliveryListQuery", () => {
  it("keeps the status beside the page", () => {
    expect(deliveryListQuery({ keysToken: "" }, "failed", "next")).toBe(
      "?status=failed&token=next"
    );
  });

  it("drops the page when only the status is named", () => {
    expect(deliveryListQuery({ keysToken: "" }, "dead")).toBe("?status=dead");
  });

  it("keeps the key list on its page", () => {
    expect(deliveryListQuery({ keysToken: "keys" }, "dead")).toBe(
      "?keys_token=keys&status=dead"
    );
  });

  it("answers the bare query for every delivery on the first page", () => {
    expect(deliveryListQuery({ keysToken: "" }, "")).toBe("?");
  });
});

describe("page links", () => {
  const current = {
    keysToken: "keys",
    status: "failed",
    token: "page",
  } as const;

  it("moves the key list and keeps the delivery list where it is", () => {
    expect(
      apiKeyPageHrefs(current, { nextToken: "next", previousToken: "" })
    ).toEqual({
      nextHref: "?keys_token=next&status=failed&token=page",
      previousHref: undefined,
    });
  });

  it("moves the delivery list and keeps the key page", () => {
    expect(
      deliveryPageHrefs(current, { nextToken: "", previousToken: "prev" })
    ).toEqual({
      nextHref: undefined,
      previousHref: "?keys_token=keys&status=failed&token=prev",
    });
  });

  it("leaves out the token of a list on its first page", () => {
    expect(
      apiKeyPageHrefs(
        { keysToken: "", status: "", token: "" },
        { nextToken: "next", previousToken: "" }
      )
    ).toEqual({ nextHref: "?keys_token=next", previousHref: undefined });
  });
});
