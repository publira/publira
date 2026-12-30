import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  endSessionOnce,
  expectSignInRedirect,
} from "#lib/auth-session.testing";
import type * as CoinsModule from "#lib/coins";

const TENANT_ID = "0194f3c0-0000-7000-8000-000000000001";

const {
  mockAssertSameOrigin,
  mockCreateCoinPack,
  mockFindTenantLocales,
  mockGetAccessToken,
  mockGetTenantCurrency,
  mockReadCoinPacksForWrite,
  mockReorderCoinPacks,
  mockRetireCoinPack,
  mockUpdateCoinPack,
  mockUpdateCoinSettings,
  mockUpdateTag,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockCreateCoinPack: vi.fn(),
  mockFindTenantLocales: vi.fn(),
  mockGetAccessToken: vi.fn(() => Promise.resolve("session-token")),
  mockGetTenantCurrency: vi.fn(),
  mockReadCoinPacksForWrite: vi.fn(),
  mockReorderCoinPacks: vi.fn(),
  mockRetireCoinPack: vi.fn(),
  mockUpdateCoinPack: vi.fn(),
  mockUpdateCoinSettings: vi.fn(),
  mockUpdateTag: vi.fn(),
}));

vi.mock("next/headers", async () => {
  const { requestWithoutSession } = await import("#lib/auth-session.testing");

  return requestWithoutSession;
});

vi.mock("#lib/locale", () => ({
  getAdminLocale: () => Promise.resolve("en"),
}));

vi.mock("next/cache", () => ({
  updateTag: mockUpdateTag,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("#lib/public-api", () => ({
  getTenantCurrency: mockGetTenantCurrency,
}));

vi.mock("#lib/tenant-locales", () => ({
  findTenantLocales: mockFindTenantLocales,
}));

vi.mock("#lib/coins", async (importOriginal) => ({
  ...(await importOriginal<typeof CoinsModule>()),
  createCoinPack: mockCreateCoinPack,
  readCoinPacksForWrite: mockReadCoinPacksForWrite,
  reorderCoinPacks: mockReorderCoinPacks,
  retireCoinPack: mockRetireCoinPack,
  updateCoinPack: mockUpdateCoinPack,
  updateCoinSettings: mockUpdateCoinSettings,
}));

const PACK_ONE = "018f0e6a-6000-7000-8000-0000000000d1";
const PACK_TWO = "018f0e6a-6000-7000-8000-0000000000d2";

const formData = (fields: Record<string, string>) => {
  const data = new FormData();
  data.set("tenant_id", TENANT_ID);

  for (const [name, value] of Object.entries(fields)) {
    data.set(name, value);
  }

  return data;
};

/** What the settings form posts with everything coins need filled in. */
const settingsForm = (fields: Record<string, string> = {}) =>
  formData({
    coin_name: "Points",
    coin_unit_amount: "10",
    contact: "support@example.com",
    currency: "JPY",
    enabled: "on",
    expiry_days: "180",
    issuer_name: "Harbor Press Ltd.",
    "name.en": "Points",
    "name.ja": "",
    notice: "Unused Points are not refunded.",
    selling: "on",
    terms_url: "https://example.com/terms",
    ...fields,
  });

/** What a pack form posts for a pack of 100 coins on sale at 1,000 yen. */
const packForm = (fields: Record<string, string> = {}) =>
  formData({
    coin_name: "Points",
    coins: "100",
    on_sale: "on",
    price: "1000",
    price_currency: "JPY",
    ...fields,
  });

const storedPack = (id: string, sortOrder: number, extra = {}) => ({
  bonusCoins: 0,
  coins: 50,
  currency: "JPY",
  id,
  onSale: true,
  price: 500,
  sold: false,
  sortOrder,
  ...extra,
});

describe("coin settings actions", () => {
  beforeEach(() => {
    mockGetTenantCurrency.mockResolvedValue("JPY");
    mockFindTenantLocales.mockResolvedValue({
      defaultLocale: "en",
      supportedLocales: ["en", "ja"],
    });
    mockUpdateCoinSettings.mockResolvedValue({ ok: true });
    mockReadCoinPacksForWrite.mockResolvedValue({
      ok: true,
      packs: [storedPack(PACK_ONE, 0), storedPack(PACK_TWO, 4)],
    });
  });

  it("saves the names, the amounts, the disclosures, and both switches", async () => {
    const { updateCoinSettingsAction } = await import("./actions");
    const result = await updateCoinSettingsAction(null, settingsForm());

    expect(result).toEqual({
      message: "The coin settings were saved.",
      ok: true,
    });
    expect(mockUpdateCoinSettings).toHaveBeenCalledWith(
      {
        coinName: "Points",
        currency: "JPY",
        defaultLocale: "en",
        settings: {
          coinUnitAmount: 10,
          contact: "support@example.com",
          enabled: true,
          expiryDays: 180,
          issuerName: "Harbor Press Ltd.",
          // The language left empty loses its name rather than saving one.
          names: [{ locale: "en", name: "Points" }],
          notice: "Unused Points are not refunded.",
          selling: true,
          termsUrl: "https://example.com/terms",
        },
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${TENANT_ID}:coins`);
  });

  it("refuses a save without the name in the default language, naming that field", async () => {
    const { updateCoinSettingsAction } = await import("./actions");

    const result = await updateCoinSettingsAction(
      null,
      settingsForm({ enabled: "", "name.en": "  ", selling: "" })
    );

    expect(result).toEqual({
      fieldErrors: { "name.en": "Enter the name in English." },
      message: expect.any(String),
      ok: false,
    });
    expect(mockUpdateCoinSettings).not.toHaveBeenCalled();
  });

  it("names every field coins cannot be turned on without", async () => {
    const { updateCoinSettingsAction } = await import("./actions");

    const result = await updateCoinSettingsAction(
      null,
      settingsForm({
        coin_unit_amount: "",
        contact: "",
        expiry_days: "",
        issuer_name: "",
        notice: "",
        terms_url: "",
      })
    );

    expect(result).toMatchObject({
      fieldErrors: {
        coin_unit_amount: "Enter what one coin is worth to turn coins on.",
        contact: "Enter a contact to turn coins on.",
        expiry_days: "Enter the days until expiry to turn coins on.",
        issuer_name: "Enter the issuer name to turn coins on.",
        notice: "Enter a notice to turn coins on.",
        terms_url: "Enter the terms URL to turn coins on.",
      },
      ok: false,
    });
    expect(mockUpdateCoinSettings).not.toHaveBeenCalled();
  });

  it("saves coins that are off with nothing but the name", async () => {
    const { updateCoinSettingsAction } = await import("./actions");

    const result = await updateCoinSettingsAction(
      null,
      formData({ currency: "JPY", "name.en": "Points" })
    );

    expect(result).toMatchObject({ ok: true });
    expect(mockUpdateCoinSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        settings: expect.objectContaining({
          coinUnitAmount: 0,
          enabled: false,
          expiryDays: 0,
          selling: false,
        }),
      }),
      "en"
    );
  });

  it("passes on a refusal the API reported against a field", async () => {
    mockUpdateCoinSettings.mockResolvedValueOnce({
      fieldErrors: { enabled: "3 readers still hold Points." },
      message: "Please check the highlighted fields.",
      ok: false,
    });

    const { updateCoinSettingsAction } = await import("./actions");

    const result = await updateCoinSettingsAction(
      null,
      settingsForm({ enabled: "" })
    );

    expect(result).toEqual({
      fieldErrors: { enabled: "3 readers still hold Points." },
      message: "Please check the highlighted fields.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("refuses a terms URL that is not an http or https address, naming that field", async () => {
    const { updateCoinSettingsAction } = await import("./actions");

    const result = await updateCoinSettingsAction(
      null,
      settingsForm({ terms_url: "ftp://example.com/terms" })
    );

    expect(result).toEqual({
      fieldErrors: {
        terms_url: "Enter an absolute URL starting with https:// or http://.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockUpdateCoinSettings).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("refuses a save while the site's languages cannot be read", async () => {
    mockFindTenantLocales.mockResolvedValueOnce(null);

    const { updateCoinSettingsAction } = await import("./actions");

    const result = await updateCoinSettingsAction(null, settingsForm());

    expect(result).toEqual({
      message:
        "Could not load the languages your site offers. Please try again later.",
      ok: false,
    });
    expect(mockUpdateCoinSettings).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("adds a pack after the others, its price read in the tenant's currency", async () => {
    mockCreateCoinPack.mockResolvedValueOnce({ ok: true, pack: {} });

    const { createCoinPackAction } = await import("./actions");

    const result = await createCoinPackAction(
      null,
      formData({
        bonus_coins: "",
        coin_name: "Points",
        coins: "100",
        on_sale: "on",
        price: "1000",
        price_currency: "JPY",
      })
    );

    expect(result).toEqual({ message: "The pack was added.", ok: true });
    expect(mockCreateCoinPack).toHaveBeenCalledWith(
      {
        coinName: "Points",
        pack: {
          bonusCoins: 0,
          coins: 100,
          currency: "JPY",
          onSale: true,
          price: 1000,
          sortOrder: 5,
        },
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${TENANT_ID}:coins`);
  });

  it("refuses a pack that would be free", async () => {
    const { createCoinPackAction } = await import("./actions");

    const result = await createCoinPackAction(
      null,
      formData({ coins: "100", price: "0", price_currency: "JPY" })
    );

    expect(result).toEqual({
      fieldErrors: {
        price:
          "Enter a price above 0, with no more decimal places than the currency has.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockCreateCoinPack).not.toHaveBeenCalled();
  });

  it("refuses a pack whose coins and bonus together pass what the API counts in", async () => {
    const { createCoinPackAction } = await import("./actions");

    // Either count is one the API takes on its own.
    const result = await createCoinPackAction(
      null,
      packForm({ bonus_coins: "1", coins: "2147483647" })
    );

    expect(result).toEqual({
      fieldErrors: {
        coins: "The Points and the bonus together are too many for one pack.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockCreateCoinPack).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("refuses another pack once the tenant offers as many as it can", async () => {
    mockReadCoinPacksForWrite.mockResolvedValueOnce({
      ok: true,
      packs: Array.from({ length: 20 }, (_, index) =>
        storedPack(`pack-${index}`, index)
      ),
    });

    const { createCoinPackAction } = await import("./actions");

    const result = await createCoinPackAction(null, packForm());

    expect(result).toEqual({
      message:
        "A tenant can offer at most 20 packs. Retire one to add another.",
      ok: false,
    });
    expect(mockCreateCoinPack).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("adds no pack when the stored ones cannot be read", async () => {
    mockReadCoinPacksForWrite.mockResolvedValueOnce({
      message: "Could not load the packs.",
      ok: false,
    });

    const { createCoinPackAction } = await import("./actions");

    const result = await createCoinPackAction(null, packForm());

    expect(result).toEqual({ message: "Could not load the packs.", ok: false });
    expect(mockCreateCoinPack).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("saves the coins, the bonus, and the price posted for an unsold pack, in the place it holds", async () => {
    mockUpdateCoinPack.mockResolvedValueOnce({ ok: true, pack: {} });

    const { updateCoinPackAction } = await import("./actions");

    const result = await updateCoinPackAction(
      null,
      packForm({
        bonus_coins: "5",
        coin_pack_id: PACK_TWO,
        coins: "120",
        price: "1200",
      })
    );

    expect(result).toEqual({ message: "The pack was saved.", ok: true });
    expect(mockUpdateCoinPack).toHaveBeenCalledWith(
      {
        coinName: "Points",
        id: PACK_TWO,
        pack: {
          bonusCoins: 5,
          coins: 120,
          currency: "JPY",
          onSale: true,
          price: 1200,
          sortOrder: 4,
        },
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${TENANT_ID}:coins`);
  });

  it("names the coins when an unsold pack is saved with coins and a bonus that together are too many", async () => {
    const { updateCoinPackAction } = await import("./actions");

    const result = await updateCoinPackAction(
      null,
      packForm({
        bonus_coins: "1",
        coin_pack_id: PACK_ONE,
        coins: "2147483647",
      })
    );

    expect(result).toEqual({
      fieldErrors: {
        coins: "The Points and the bonus together are too many for one pack.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockUpdateCoinPack).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("names the price when an unsold pack is saved with one of 0", async () => {
    const { updateCoinPackAction } = await import("./actions");

    const result = await updateCoinPackAction(
      null,
      packForm({ coin_pack_id: PACK_ONE, price: "0" })
    );

    expect(result).toEqual({
      fieldErrors: {
        price:
          "Enter a price above 0, with no more decimal places than the currency has.",
      },
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockUpdateCoinPack).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("saves no pack when the stored ones cannot be read", async () => {
    mockReadCoinPacksForWrite.mockResolvedValueOnce({
      message: "Could not load the packs.",
      ok: false,
    });

    const { updateCoinPackAction } = await import("./actions");

    const result = await updateCoinPackAction(
      null,
      packForm({ coin_pack_id: PACK_ONE })
    );

    expect(result).toEqual({ message: "Could not load the packs.", ok: false });
    expect(mockUpdateCoinPack).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("refuses to save a pack that is no longer among the stored ones", async () => {
    mockReadCoinPacksForWrite.mockResolvedValueOnce({
      ok: true,
      packs: [storedPack(PACK_ONE, 0)],
    });

    const { updateCoinPackAction } = await import("./actions");

    const result = await updateCoinPackAction(
      null,
      packForm({ coin_pack_id: PACK_TWO })
    );

    expect(result).toEqual({
      message: "The pack no longer exists. Reload the page.",
      ok: false,
    });
    expect(mockUpdateCoinPack).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("keeps what a sold pack was bought for, and changes only whether it is on sale", async () => {
    mockReadCoinPacksForWrite.mockResolvedValueOnce({
      ok: true,
      packs: [storedPack(PACK_ONE, 3, { sold: true })],
    });
    mockUpdateCoinPack.mockResolvedValueOnce({ ok: true, pack: {} });

    const { updateCoinPackAction } = await import("./actions");

    const result = await updateCoinPackAction(
      null,
      formData({
        coin_name: "Points",
        coin_pack_id: PACK_ONE,
        // A crafted post cannot change what was bought.
        coins: "999",
        price: "1",
        price_currency: "JPY",
      })
    );

    expect(result).toEqual({ message: "The pack was saved.", ok: true });
    expect(mockUpdateCoinPack).toHaveBeenCalledWith(
      {
        coinName: "Points",
        id: PACK_ONE,
        pack: expect.objectContaining({
          coins: 50,
          currency: "",
          onSale: false,
          price: 500,
          sortOrder: 3,
        }),
        tenantId: TENANT_ID,
      },
      "en"
    );
  });

  it("writes a new order and drops the tag even when the write was refused", async () => {
    mockReorderCoinPacks.mockResolvedValueOnce({
      message: "Could not change the order of the packs.",
      ok: false,
    });

    const { reorderCoinPacksAction } = await import("./actions");

    const result = await reorderCoinPacksAction(
      formData({
        ids: JSON.stringify([PACK_TWO, PACK_ONE]),
        expected_ids: JSON.stringify([PACK_ONE, PACK_TWO]),
      })
    );

    expect(result).toEqual({
      message: "Could not change the order of the packs.",
      ok: false,
    });
    expect(mockReorderCoinPacks).toHaveBeenCalledWith(
      {
        expectedIds: [PACK_ONE, PACK_TWO],
        ids: [PACK_TWO, PACK_ONE],
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${TENANT_ID}:coins`);
  });

  it("refuses a pack order that does not match the one it replaces before anything is sent", async () => {
    const { reorderCoinPacksAction } = await import("./actions");

    const result = await reorderCoinPacksAction(
      formData({
        ids: JSON.stringify([PACK_ONE]),
        expected_ids: JSON.stringify([PACK_ONE, PACK_TWO]),
      })
    );

    expect(result).toEqual({
      message:
        "Could not change the order of the packs. Please try again later.",
      ok: false,
    });
    expect(mockReorderCoinPacks).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("retireCoinPackAction", () => {
  it("retires the pack and clears the tag its list is read under", async () => {
    mockRetireCoinPack.mockResolvedValueOnce({ ok: true });

    const { retireCoinPackAction } = await import("./actions");

    const result = await retireCoinPackAction(
      null,
      formData({ coin_pack_id: PACK_ONE })
    );

    expect(result).toEqual({ message: "The pack was retired.", ok: true });
    expect(mockRetireCoinPack).toHaveBeenCalledWith(
      { id: PACK_ONE, tenantId: TENANT_ID },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${TENANT_ID}:coins`);
  });

  it("refuses a form that does not say which pack before calling the API", async () => {
    const { retireCoinPackAction } = await import("./actions");

    const result = await retireCoinPackAction(
      null,
      formData({ coin_pack_id: "" })
    );

    expect(result).toEqual({
      message: "The pack no longer exists. Reload the page.",
      ok: false,
    });
    expect(mockRetireCoinPack).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("passes on the API's refusal and leaves the cache tag alone", async () => {
    mockRetireCoinPack.mockResolvedValueOnce({
      message: "Could not retire the pack.",
      ok: false,
    });

    const { retireCoinPackAction } = await import("./actions");

    const result = await retireCoinPackAction(
      null,
      formData({ coin_pack_id: PACK_ONE })
    );

    expect(result).toEqual({
      message: "Could not retire the pack.",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

const expectNothingSent = () => {
  expect(mockUpdateCoinSettings).not.toHaveBeenCalled();
  expect(mockCreateCoinPack).not.toHaveBeenCalled();
  expect(mockUpdateCoinPack).not.toHaveBeenCalled();
  expect(mockRetireCoinPack).not.toHaveBeenCalled();
  expect(mockReorderCoinPacks).not.toHaveBeenCalled();
  expect(mockUpdateTag).not.toHaveBeenCalled();
};

describe("a write the request may not make", () => {
  beforeEach(() => {
    mockGetTenantCurrency.mockResolvedValue("JPY");
    mockFindTenantLocales.mockResolvedValue({
      defaultLocale: "en",
      supportedLocales: ["en", "ja"],
    });
    mockReadCoinPacksForWrite.mockResolvedValue({
      ok: true,
      packs: [storedPack(PACK_ONE, 0), storedPack(PACK_TWO, 4)],
    });
  });

  const writes = [
    [
      "updateCoinSettingsAction",
      async (actions: typeof import("./actions")) =>
        await actions.updateCoinSettingsAction(null, settingsForm()),
    ],
    [
      "createCoinPackAction",
      async (actions: typeof import("./actions")) =>
        await actions.createCoinPackAction(null, packForm()),
    ],
    [
      "updateCoinPackAction",
      async (actions: typeof import("./actions")) =>
        await actions.updateCoinPackAction(
          null,
          packForm({ coin_pack_id: PACK_ONE })
        ),
    ],
    [
      "retireCoinPackAction",
      async (actions: typeof import("./actions")) =>
        await actions.retireCoinPackAction(
          null,
          formData({ coin_pack_id: PACK_ONE })
        ),
    ],
    [
      "reorderCoinPacksAction",
      async (actions: typeof import("./actions")) =>
        await actions.reorderCoinPacksAction(
          formData({
            ids: JSON.stringify([PACK_TWO, PACK_ONE]),
            expected_ids: JSON.stringify([PACK_ONE, PACK_TWO]),
          })
        ),
    ],
  ] as const;

  it.each(writes)(
    "%s is refused for a request from another origin",
    async (_name, run) => {
      mockAssertSameOrigin.mockRejectedValueOnce(
        new Error("cross-origin request")
      );

      await expect(run(await import("./actions"))).rejects.toThrow(
        "cross-origin request"
      );

      expectNothingSent();
    }
  );

  it.each(writes)(
    "%s goes to sign-in for a request without a session",
    async (_name, run) => {
      await endSessionOnce(mockGetAccessToken);

      await expectSignInRedirect(run(await import("./actions")));

      expectNothingSent();
    }
  );
});
