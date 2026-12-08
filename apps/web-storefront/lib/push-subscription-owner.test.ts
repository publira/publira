import { describe, expect, it } from "vitest";

import { pushSubscriptionOwnerKey } from "./push-subscription-owner";

const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER_TENANT_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

describe("pushSubscriptionOwnerKey", () => {
  it("names the same reader the same way every time", () => {
    expect(pushSubscriptionOwnerKey(TENANT_ID, "reader-1")).toBe(
      pushSubscriptionOwnerKey(TENANT_ID, "reader-1")
    );
  });

  it("tells readers, and one reader's accounts on two tenants, apart", () => {
    const key = pushSubscriptionOwnerKey(TENANT_ID, "reader-1");

    expect(pushSubscriptionOwnerKey(TENANT_ID, "reader-2")).not.toBe(key);
    expect(pushSubscriptionOwnerKey(OTHER_TENANT_ID, "reader-1")).not.toBe(key);
  });

  it("does not carry the public ID it was made from", () => {
    expect(pushSubscriptionOwnerKey(TENANT_ID, "reader-1")).not.toContain(
      "reader-1"
    );
  });
});
