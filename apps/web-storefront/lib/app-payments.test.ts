import { AppPurchaseRoute } from "@publira/api-client/public/types";
import { describe, expect, it } from "vitest";

import {
  appAcceptsPayments,
  episodeSaleDestination,
  toTenantAppPayments,
} from "./app-payments";

const response = (
  overrides: Partial<Parameters<typeof toTenantAppPayments>[0]>
): Parameters<typeof toTenantAppPayments>[0] => ({
  acceptsAppStorePayments: false,
  acceptsGooglePlayPayments: false,
  acceptsPayments: false,
  appPurchaseRoute: AppPurchaseRoute.EXTERNAL_CHECKOUT,
  ...overrides,
});

describe("toTenantAppPayments", () => {
  describe("through the external checkout", () => {
    it("sells on both platforms while the site takes payments", () => {
      expect(
        toTenantAppPayments(
          response({
            acceptsAppStorePayments: false,
            acceptsGooglePlayPayments: false,
            acceptsPayments: true,
            appPurchaseRoute: AppPurchaseRoute.EXTERNAL_CHECKOUT,
          })
        )
      ).toEqual({ appStore: true, googlePlay: true });
    });

    it("sells nowhere while the site cannot take payments", () => {
      expect(
        toTenantAppPayments(
          response({
            acceptsPayments: false,
            appPurchaseRoute: AppPurchaseRoute.EXTERNAL_CHECKOUT,
          })
        )
      ).toEqual({ appStore: false, googlePlay: false });
    });

    it("reads a route the response does not name as the external checkout", () => {
      expect(
        toTenantAppPayments(
          response({
            acceptsPayments: true,
            appPurchaseRoute: AppPurchaseRoute.UNSPECIFIED,
          })
        )
      ).toEqual({ appStore: true, googlePlay: true });
    });
  });

  describe("through the stores", () => {
    it("sells on the platform whose store is ready without a web payment provider", () => {
      expect(
        toTenantAppPayments(
          response({
            acceptsAppStorePayments: true,
            acceptsGooglePlayPayments: false,
            acceptsPayments: false,
            appPurchaseRoute: AppPurchaseRoute.STORE,
          })
        )
      ).toEqual({ appStore: true, googlePlay: false });
    });

    it("sells nowhere while no store is ready, even where the site takes payments", () => {
      expect(
        toTenantAppPayments(
          response({
            acceptsAppStorePayments: false,
            acceptsGooglePlayPayments: false,
            acceptsPayments: true,
            appPurchaseRoute: AppPurchaseRoute.STORE,
          })
        )
      ).toEqual({ appStore: false, googlePlay: false });
    });
  });
});

describe("appAcceptsPayments", () => {
  it("counts the app as selling while either platform sells", () => {
    expect(appAcceptsPayments({ appStore: false, googlePlay: true })).toBe(
      true
    );
  });

  it("counts the app as selling nowhere while neither platform does", () => {
    expect(appAcceptsPayments({ appStore: false, googlePlay: false })).toBe(
      false
    );
  });
});

describe("episodeSaleDestination", () => {
  it("sells an episode sold on both through the site while it takes payments", () => {
    expect(episodeSaleDestination("all", { app: true, web: true })).toBe("web");
  });

  it("sends an episode sold on both to the app while only the app can sell it", () => {
    expect(episodeSaleDestination("all", { app: true, web: false })).toBe(
      "app"
    );
  });

  it("sends an episode sold in the app alone to the app even where the site takes payments", () => {
    expect(episodeSaleDestination("app", { app: true, web: true })).toBe("app");
  });

  it("never sends an episode sold on the web alone to the app", () => {
    expect(episodeSaleDestination("web", { app: true, web: false })).toBe(
      "none"
    );
  });

  it("sells an episode nowhere while neither the site nor the app can sell it", () => {
    expect(episodeSaleDestination("all", { app: false, web: false })).toBe(
      "none"
    );
  });
});
