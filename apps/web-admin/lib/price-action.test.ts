import { beforeEach, describe, expect, it, vi } from "vitest";

import { parseCampaignPrice, parseTenantPrice } from "./price-action";

const { mockGetTenantCurrency } = vi.hoisted(() => ({
  mockGetTenantCurrency: vi.fn(),
}));

vi.mock("./public-api", () => ({
  getTenantCurrency: mockGetTenantCurrency,
}));

const TENANT_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

const CURRENCY_CHANGED = {
  message:
    "The tenant's currency changed after this form was opened. Reload the page and enter the price again.",
  ok: false,
  reason: "currency",
};

beforeEach(() => {
  vi.clearAllMocks();
  mockGetTenantCurrency.mockResolvedValue("USD");
});

describe("parseTenantPrice", () => {
  it("reads the price in the currency the tenant sells in now", async () => {
    await expect(
      parseTenantPrice("4.99", "USD", TENANT_ID, "en")
    ).resolves.toEqual({ currency: "USD", ok: true, value: 499 });
    expect(mockGetTenantCurrency).toHaveBeenCalledWith(TENANT_ID);
  });

  it("refuses every price while the tenant's currency cannot be read", async () => {
    mockGetTenantCurrency.mockResolvedValue(null);

    await expect(
      parseTenantPrice("500", "USD", TENANT_ID, "en")
    ).resolves.toEqual({
      message:
        "The tenant's currency could not be read, so a price cannot be entered right now.",
      ok: false,
      reason: "currency",
    });
  });

  it("refuses a price typed before the tenant's currency changed", async () => {
    await expect(
      parseTenantPrice("500", "JPY", TENANT_ID, "en")
    ).resolves.toEqual(CURRENCY_CHANGED);
  });

  it("words a value that is no price as the caller asks", async () => {
    await expect(
      parseTenantPrice("4.999", "USD", TENANT_ID, "en")
    ).resolves.toEqual({
      message:
        "Price must be 0 or more, with no more decimal places than the currency has.",
      ok: false,
      reason: "value",
    });
    await expect(
      parseTenantPrice("4.999", "USD", TENANT_ID, "en", "Not a price.")
    ).resolves.toEqual({ message: "Not a price.", ok: false, reason: "value" });
  });
});

describe("parseCampaignPrice", () => {
  it("reads a price above zero", async () => {
    await expect(
      parseCampaignPrice(
        { price: "0.01", priceCurrency: "USD" },
        TENANT_ID,
        "en"
      )
    ).resolves.toEqual({ currency: "USD", ok: true, value: 1 });
  });

  it.each(["", "0", "0.00", "-1"])(
    "refuses %j as a price that is not above zero",
    async (price) => {
      await expect(
        parseCampaignPrice({ price, priceCurrency: "USD" }, TENANT_ID, "en")
      ).resolves.toEqual({
        message:
          "Campaign price must be more than 0, with no more decimal places than the currency has.",
        ok: false,
        reason: "value",
      });
    }
  );

  it("refuses a price typed before the tenant's currency changed", async () => {
    await expect(
      parseCampaignPrice(
        { price: "500", priceCurrency: "JPY" },
        TENANT_ID,
        "en"
      )
    ).resolves.toEqual(CURRENCY_CHANGED);
  });
});
