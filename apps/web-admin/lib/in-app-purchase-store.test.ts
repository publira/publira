import { InAppPurchaseStore } from "@publira/api-client/admin/types";
import { describe, expect, it } from "vitest";

import { inAppPurchaseStoreName } from "./in-app-purchase-store";

describe("inAppPurchaseStoreName", () => {
  it("names the store the enum names", () => {
    expect(
      inAppPurchaseStoreName({
        inAppPurchaseStore: InAppPurchaseStore.APP_STORE,
        store: "",
      })
    ).toBe("app_store");
    expect(
      inAppPurchaseStoreName({
        inAppPurchaseStore: InAppPurchaseStore.GOOGLE_PLAY,
        store: "",
      })
    ).toBe("google_play");
  });

  it("reads the name from a server that sends no enum", () => {
    expect(
      inAppPurchaseStoreName({
        inAppPurchaseStore: InAppPurchaseStore.UNSPECIFIED,
        store: "google_play",
      })
    ).toBe("google_play");
  });

  it("answers no store for a record no store charged", () => {
    expect(
      inAppPurchaseStoreName({
        inAppPurchaseStore: InAppPurchaseStore.UNSPECIFIED,
        store: "",
      })
    ).toBe("");
  });
});
