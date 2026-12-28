import { bindMessages } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type * as NextHeadersModule from "next/headers";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type * as AuthSessionModule from "#lib/auth-session";
import {
  endSessionOnce,
  expectSignInRedirect,
} from "#lib/auth-session.testing";

const {
  mockAssertSameOrigin,
  mockCreatePromotionCode,
  mockDeletePromotionCode,
  mockGetAccessToken,
  mockCookies,
  mockGetTenantDisplayLocale,
  mockGetTenantCurrency,
  mockListAllEpisodesForTenant,
  mockListVolumes,
  mockReadTenantTimeZone,
  mockRedirect,
  mockSetPromotionCodePaused,
  mockUpdatePromotionCode,
  mockUpdateTag,
  mockVerifyAdminSession,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockCreatePromotionCode: vi.fn(),
  mockDeletePromotionCode: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockCookies: vi.fn(),
  mockGetTenantDisplayLocale: vi.fn(),
  mockGetTenantCurrency: vi.fn(),
  mockListAllEpisodesForTenant: vi.fn(),
  mockListVolumes: vi.fn(),
  mockReadTenantTimeZone: vi.fn(),
  // `redirect()` ends the Action by throwing, which the tests stand in for.
  mockRedirect: vi.fn((url: string) => {
    throw new Error(`redirect:${url}`);
  }),
  mockSetPromotionCodePaused: vi.fn(),
  mockUpdatePromotionCode: vi.fn(),
  mockUpdateTag: vi.fn(),
  mockVerifyAdminSession: vi.fn(),
}));

vi.mock("next/headers", async (importOriginal) => {
  const { requestWithoutSession } = await import("#lib/auth-session.testing");

  return {
    ...(await importOriginal<typeof NextHeadersModule>()),
    cookies: mockCookies,
    headers: requestWithoutSession.headers,
  };
});

vi.mock("next/cache", () => ({
  updateTag: mockUpdateTag,
}));

vi.mock("next/navigation", () => ({
  redirect: mockRedirect,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("#lib/public-api", () => ({
  getTenantCurrency: mockGetTenantCurrency,
  getTenantDisplayLocale: mockGetTenantDisplayLocale,
}));

vi.mock("#lib/tenant-timezone", () => ({
  readTenantTimeZone: mockReadTenantTimeZone,
}));

vi.mock("#lib/episode", () => ({
  listAllEpisodesForTenant: mockListAllEpisodesForTenant,
}));

vi.mock("#lib/volume", () => ({
  listVolumes: mockListVolumes,
}));

vi.mock("#lib/auth-session", async (importOriginal) => ({
  ...(await importOriginal<typeof AuthSessionModule>()),
  verifyAdminSession: mockVerifyAdminSession,
}));

vi.mock("#lib/promotion-code", () => ({
  createPromotionCode: mockCreatePromotionCode,
  deletePromotionCode: mockDeletePromotionCode,
  promotionCodesCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:promotion-codes`,
  setPromotionCodePaused: mockSetPromotionCodePaused,
  updatePromotionCode: mockUpdatePromotionCode,
}));

const CODE_ID = "018f0e6a-7000-7000-8000-000000000001";
const SERIES_ID = "018f0e6a-7000-7000-8000-000000000201";

/** What the create form posts, a percentage off the whole catalog. */
const createFormData = (fields: Record<string, string | null> = {}) => {
  const formData = new FormData();
  formData.set("tenant_id", TENANT_ID);
  formData.set("discount_currency", "JPY");
  formData.set("code", " welcome10 ");
  formData.set("discount_kind", "percent");
  formData.set("discount_value", "10");
  formData.set("target_kind", "catalog");
  formData.set("target_id", "");
  formData.set("starts_at", "");
  formData.set("ends_at", "");
  formData.set("max_redemptions", "");
  formData.set("max_redemptions_per_reader", "1");

  for (const [name, value] of Object.entries(fields)) {
    formData.delete(name);

    if (value !== null) {
      formData.set(name, value);
    }
  }

  return formData;
};

const TENANT_ID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

const setLocaleCookie = (value?: string) => {
  mockCookies.mockResolvedValue({
    get: (name: string) =>
      name === "publira_locale" && value !== undefined
        ? { name, value }
        : undefined,
  });
};

// The option-list Actions resolve the operator's language from the cookie;
// most tests here are about something else and read in English.
beforeEach(() => {
  setLocaleCookie("en");
});

const savedCode = { code: "WELCOME10", id: CODE_ID };

// Evaluating the Actions' module graph for the first time takes far longer than
// any test's own work, so it is paid here rather than inside one test's timeout.
beforeAll(async () => {
  await import("./actions");
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.resetModules();
  // `withAdminSessionReauth` resolves the session before the mutation runs;
  // without a token every Action under test would redirect to /login.
  mockGetAccessToken.mockResolvedValue("session-token");
  mockGetTenantCurrency.mockResolvedValue("JPY");
  mockReadTenantTimeZone.mockResolvedValue("Asia/Tokyo");
});

describe("createPromotionCodeAction", () => {
  it("creates the code in capitals and opens it in the drawer", async () => {
    mockCreatePromotionCode.mockResolvedValueOnce({
      code: savedCode,
      ok: true,
    });

    const { createPromotionCodeAction } = await import("./actions");

    await expect(
      createPromotionCodeAction(null, createFormData())
    ).rejects.toThrow(`redirect:/promotion-codes?code=${CODE_ID}&created=1`);
    expect(mockCreatePromotionCode).toHaveBeenCalledWith(
      {
        code: "WELCOME10",
        currency: "",
        discountKind: "percent",
        discountValue: 10,
        // A blank bound is no bound, and a blank limit no limit.
        limits: {
          endsAt: "",
          maxRedemptions: 0,
          maxRedemptionsPerReader: 1,
          startsAt: "",
        },
        targetId: "",
        targetKind: "catalog",
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:promotion-codes`
    );
  });

  it("reads an amount in the tenant's currency and the window in its zone", async () => {
    mockCreatePromotionCode.mockResolvedValueOnce({
      code: savedCode,
      ok: true,
    });

    const { createPromotionCodeAction } = await import("./actions");

    await expect(
      createPromotionCodeAction(
        null,
        createFormData({
          discount_kind: "amount",
          discount_value: "100",
          ends_at: "",
          ends_at_local: null,
          starts_at: "2026-12-01T00:00",
          target_id: SERIES_ID,
          target_kind: "series",
        })
      )
    ).rejects.toThrow("redirect:");
    expect(mockCreatePromotionCode).toHaveBeenCalledWith(
      expect.objectContaining({
        currency: "JPY",
        discountKind: "amount",
        discountValue: 100,
        limits: expect.objectContaining({
          startsAt: "2026-11-30T15:00:00Z",
        }),
        targetId: SERIES_ID,
        targetKind: "series",
      }),
      "en"
    );
  });

  it.each([
    ["code", { code: "WELCOME 10" }],
    ["discount_value", { discount_value: "0" }],
    ["discount_value", { discount_value: "101" }],
    ["discount_value", { discount_value: "12.5" }],
    ["discount_value", { discount_kind: "amount", discount_value: "0" }],
    ["target_id", { target_kind: "label" }],
    ["max_redemptions", { max_redemptions: "-1" }],
    ["max_redemptions", { max_redemptions: "1.5" }],
    [
      "ends_at",
      {
        ends_at: "2026-12-01T00:00:00Z",
        starts_at: "2026-12-02T00:00:00Z",
      },
    ],
    [
      "ends_at",
      {
        ends_at: "2026-12-01T00:00:00Z",
        starts_at: "2026-12-01T00:00:00Z",
      },
    ],
    ["starts_at", { starts_at: "not-a-date" }],
    ["ends_at", { ends_at: "2026-13-01T00:00" }],
  ])(
    "refuses a bad %s beside the field, sending nothing",
    async (field, fields) => {
      const { createPromotionCodeAction } = await import("./actions");

      const state = await createPromotionCodeAction(
        null,
        createFormData(fields)
      );

      expect(state?.ok).toBe(false);
      expect(state?.fieldErrors?.[field]).toBeTruthy();
      expect(mockCreatePromotionCode).not.toHaveBeenCalled();
      expect(mockUpdateTag).not.toHaveBeenCalled();
    }
  );

  it.each([1, 100])("takes %d percent off", async (percent) => {
    mockCreatePromotionCode.mockResolvedValueOnce({
      code: savedCode,
      ok: true,
    });

    const { createPromotionCodeAction } = await import("./actions");

    await expect(
      createPromotionCodeAction(
        null,
        createFormData({ discount_value: String(percent) })
      )
    ).rejects.toThrow("redirect:");
    expect(mockCreatePromotionCode).toHaveBeenCalledWith(
      expect.objectContaining({
        discountKind: "percent",
        discountValue: percent,
      }),
      "en"
    );
  });

  // No field on the form changes the currency, so the refusal is beside none.
  it("refuses an amount typed in a currency the tenant no longer sells in", async () => {
    mockGetTenantCurrency.mockResolvedValue("USD");

    const { createPromotionCodeAction } = await import("./actions");

    const state = await createPromotionCodeAction(
      null,
      createFormData({ discount_kind: "amount", discount_value: "100" })
    );

    expect(state).toEqual({
      message:
        "The tenant's currency changed after this form was opened. Reload the page and enter the price again.",
      ok: false,
    });
    expect(mockCreatePromotionCode).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("creates nothing while the tenant time zone cannot be read", async () => {
    mockReadTenantTimeZone.mockResolvedValue(null);

    const { createPromotionCodeAction } = await import("./actions");

    const state = await createPromotionCodeAction(
      null,
      createFormData({ starts_at: "2026-11-01T09:00" })
    );

    expect(state).toEqual({
      message:
        "Could not load the time zone, so nothing was saved. Please try again later.",
      ok: false,
    });
    expect(mockCreatePromotionCode).not.toHaveBeenCalled();
  });

  it("answers what the API refused, on the field it named", async () => {
    mockCreatePromotionCode.mockResolvedValueOnce({
      fieldErrors: { code: "Another promotion code is already spelled so." },
      message: "Check the highlighted fields.",
      ok: false,
    });

    const { createPromotionCodeAction } = await import("./actions");

    const state = await createPromotionCodeAction(null, createFormData());

    expect(state).toMatchObject({
      fieldErrors: { code: "Another promotion code is already spelled so." },
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });
});

describe("updatePromotionCodeAction", () => {
  it("saves the limits and goes back to the code on the same page of the list", async () => {
    mockUpdatePromotionCode.mockResolvedValueOnce({
      code: savedCode,
      ok: true,
    });

    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("promotion_code_id", CODE_ID);
    formData.set("list_token", "page-2");
    formData.set("starts_at", "");
    formData.set("ends_at", "2027-01-01T00:00:00Z");
    formData.set("max_redemptions", "50");
    formData.set("max_redemptions_per_reader", "");

    const { updatePromotionCodeAction } = await import("./actions");

    await expect(updatePromotionCodeAction(null, formData)).rejects.toThrow(
      `redirect:/promotion-codes?code=${CODE_ID}&token=page-2&saved=1`
    );
    expect(mockUpdatePromotionCode).toHaveBeenCalledWith(
      {
        id: CODE_ID,
        limits: {
          endsAt: "2027-01-01T00:00:00Z",
          maxRedemptions: 50,
          maxRedemptionsPerReader: 0,
          startsAt: "",
        },
        tenantId: TENANT_ID,
      },
      "en"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:promotion-codes`
    );
  });

  it("reads the window's wall clocks in the tenant time zone", async () => {
    mockUpdatePromotionCode.mockResolvedValueOnce({
      code: savedCode,
      ok: true,
    });

    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("promotion_code_id", CODE_ID);
    formData.set("list_token", "");
    // Zone-less wall clocks, as posted by <input type="datetime-local">.
    formData.set("starts_at", "2026-12-01T00:00");
    formData.set("ends_at", "2027-01-01T00:00");
    formData.set("max_redemptions", "");
    formData.set("max_redemptions_per_reader", "");

    const { updatePromotionCodeAction } = await import("./actions");

    await expect(updatePromotionCodeAction(null, formData)).rejects.toThrow(
      "redirect:"
    );
    // JST (UTC+9) — midnight in Tokyo is 15:00Z the day before.
    expect(mockUpdatePromotionCode).toHaveBeenCalledWith(
      expect.objectContaining({
        limits: expect.objectContaining({
          endsAt: "2026-12-31T15:00:00Z",
          startsAt: "2026-11-30T15:00:00Z",
        }),
      }),
      "en"
    );
  });

  it("saves nothing while the tenant time zone cannot be read", async () => {
    mockReadTenantTimeZone.mockResolvedValue(null);

    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("promotion_code_id", CODE_ID);
    formData.set("list_token", "");
    formData.set("starts_at", "");
    formData.set("ends_at", "2027-01-01T09:00");
    formData.set("max_redemptions", "");
    formData.set("max_redemptions_per_reader", "");

    const { updatePromotionCodeAction } = await import("./actions");

    const state = await updatePromotionCodeAction(null, formData);

    expect(state).toEqual({
      message:
        "Could not load the time zone, so nothing was saved. Please try again later.",
      ok: false,
    });
    expect(mockUpdatePromotionCode).not.toHaveBeenCalled();
  });

  it("refuses an end that names no instant rather than dropping the end", async () => {
    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("promotion_code_id", CODE_ID);
    formData.set("list_token", "");
    formData.set("starts_at", "");
    formData.set("ends_at", "not-a-date");
    formData.set("max_redemptions", "");
    formData.set("max_redemptions_per_reader", "");

    const { updatePromotionCodeAction } = await import("./actions");

    const state = await updatePromotionCodeAction(null, formData);

    expect(state).toMatchObject({
      fieldErrors: { ends_at: "Enter a valid end date and time." },
      ok: false,
    });
    expect(mockUpdatePromotionCode).not.toHaveBeenCalled();
  });
});

describe("setPromotionCodePausedAction", () => {
  it.each([
    ["1", true, "WELCOME10 was paused."],
    ["0", false, "WELCOME10 was resumed."],
  ])("posts paused=%s and says so", async (paused, expected, message) => {
    mockSetPromotionCodePaused.mockResolvedValueOnce({
      code: savedCode,
      ok: true,
    });

    const formData = new FormData();
    formData.set("tenant_id", TENANT_ID);
    formData.set("promotion_code_id", CODE_ID);
    formData.set("paused", paused);

    const { setPromotionCodePausedAction } = await import("./actions");

    const state = await setPromotionCodePausedAction(null, formData);

    expect(mockSetPromotionCodePaused).toHaveBeenCalledWith(
      { id: CODE_ID, paused: expected, tenantId: TENANT_ID },
      "en"
    );
    expect(state?.ok).toBe(true);
    expect(state?.message).toContain(message);
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${TENANT_ID}:promotion-codes`
    );
  });
});

describe("deletePromotionCodeAction", () => {
  it.each([
    ["", "redirect:/promotion-codes?deleted=1"],
    ["page-2", "redirect:/promotion-codes?token=page-2&deleted=1"],
  ])(
    "deletes the code and closes the drawer on the list (token %j)",
    async (token, url) => {
      mockDeletePromotionCode.mockResolvedValueOnce({ ok: true });

      const formData = new FormData();
      formData.set("tenant_id", TENANT_ID);
      formData.set("promotion_code_id", CODE_ID);
      formData.set("list_token", token);

      const { deletePromotionCodeAction } = await import("./actions");

      await expect(deletePromotionCodeAction(null, formData)).rejects.toThrow(
        url
      );
      expect(mockDeletePromotionCode).toHaveBeenCalledWith(
        { id: CODE_ID, listToken: token, tenantId: TENANT_ID },
        "en"
      );
      expect(mockUpdateTag).toHaveBeenCalledWith(
        `tenant:${TENANT_ID}:promotion-codes`
      );
    }
  );
});

describe("listPromotionCodeTargetOptionsAction", () => {
  it("offers a series' volumes by their UUID", async () => {
    mockListVolumes.mockResolvedValueOnce({
      ok: true,
      volumes: [{ id: "VOLUME-UUID", publicId: "VOLUME001", title: "Vol. 1" }],
    });

    const { listPromotionCodeTargetOptionsAction } = await import("./actions");

    await expect(
      listPromotionCodeTargetOptionsAction({
        kind: "volume",
        seriesId: SERIES_ID,
        tenantId: TENANT_ID,
      })
    ).resolves.toEqual({
      ok: true,
      options: [{ id: "VOLUME-UUID", label: "Vol. 1" }],
    });
    expect(mockVerifyAdminSession).toHaveBeenCalledWith(TENANT_ID);
  });

  it("offers a series' episodes with their public IDs", async () => {
    mockListAllEpisodesForTenant.mockResolvedValueOnce({
      episodes: [
        { id: "EPISODE-UUID", publicId: "EPISODE001", title: "Episode 1" },
      ],
      ok: true,
    });

    const { listPromotionCodeTargetOptionsAction } = await import("./actions");

    await expect(
      listPromotionCodeTargetOptionsAction({
        kind: "episode",
        seriesId: SERIES_ID,
        tenantId: TENANT_ID,
      })
    ).resolves.toEqual({
      ok: true,
      options: [{ id: "EPISODE-UUID", label: "Episode 1 (EPISODE001)" }],
    });
    expect(mockVerifyAdminSession).toHaveBeenCalledWith(TENANT_ID);
  });

  // An Action's arguments come from the client, so the language it answers in
  // is resolved on the server, as every console screen resolves it.
  it("words the episodes in the language of the operator's locale cookie", async () => {
    setLocaleCookie("ja");
    mockListAllEpisodesForTenant.mockResolvedValueOnce({
      episodes: [
        { id: "EPISODE-UUID", publicId: "EPISODE001", title: "Episode 1" },
      ],
      ok: true,
    });

    const { listPromotionCodeTargetOptionsAction } = await import("./actions");

    await expect(
      listPromotionCodeTargetOptionsAction({
        kind: "episode",
        seriesId: SERIES_ID,
        tenantId: TENANT_ID,
      })
    ).resolves.toEqual({
      ok: true,
      options: [
        {
          id: "EPISODE-UUID",
          label: bindMessages(sharedCatalog("ja"), "ja")(
            "admin.promotion_codes.form.target_option",
            { id: "EPISODE001", title: "Episode 1" }
          ),
        },
      ],
    });
    expect(mockGetTenantDisplayLocale).not.toHaveBeenCalled();
    expect(mockListAllEpisodesForTenant).toHaveBeenCalledWith(
      { seriesId: SERIES_ID, tenantId: TENANT_ID },
      "ja"
    );
  });

  it("reads the volumes in the tenant's default language when there is no cookie", async () => {
    setLocaleCookie();
    mockGetTenantDisplayLocale.mockResolvedValueOnce("ko");
    mockListVolumes.mockResolvedValueOnce({ ok: true, volumes: [] });

    const { listPromotionCodeTargetOptionsAction } = await import("./actions");

    await listPromotionCodeTargetOptionsAction({
      kind: "volume",
      seriesId: SERIES_ID,
      tenantId: TENANT_ID,
    });

    expect(mockGetTenantDisplayLocale).toHaveBeenCalledWith(TENANT_ID);
    expect(mockListVolumes).toHaveBeenCalledWith(
      { seriesId: SERIES_ID, tenantId: TENANT_ID },
      "ko"
    );
  });

  // The tenant comes from the client, and both lists are read with the service
  // credential, which answers for any tenant.
  it.each(["episode", "volume"])(
    "reads no %s for an operator the tenant turns away",
    async (kind) => {
      const loginRedirect = new Error("NEXT_REDIRECT");
      mockVerifyAdminSession.mockRejectedValueOnce(loginRedirect);

      const { listPromotionCodeTargetOptionsAction } =
        await import("./actions");

      await expect(
        listPromotionCodeTargetOptionsAction({
          kind,
          seriesId: SERIES_ID,
          tenantId: TENANT_ID,
        })
      ).rejects.toBe(loginRedirect);

      expect(mockVerifyAdminSession).toHaveBeenCalledWith(TENANT_ID);
      expect(mockListAllEpisodesForTenant).not.toHaveBeenCalled();
      expect(mockListVolumes).not.toHaveBeenCalled();
    }
  );
});

/** The fields a row's controls post: the code they act on, and the list page. */
const rowFormData = (fields: Record<string, string> = {}) => {
  const formData = new FormData();
  formData.set("tenant_id", TENANT_ID);
  formData.set("promotion_code_id", CODE_ID);
  formData.set("list_token", "");

  for (const [name, value] of Object.entries(fields)) {
    formData.set(name, value);
  }

  return formData;
};

const expectNothingSent = () => {
  expect(mockCreatePromotionCode).not.toHaveBeenCalled();
  expect(mockUpdatePromotionCode).not.toHaveBeenCalled();
  expect(mockSetPromotionCodePaused).not.toHaveBeenCalled();
  expect(mockDeletePromotionCode).not.toHaveBeenCalled();
  expect(mockUpdateTag).not.toHaveBeenCalled();
};

describe("a write the API refuses", () => {
  const refusal = { message: "Could not find the promotion code.", ok: false };

  it.each([
    [
      "updatePromotionCodeAction",
      mockUpdatePromotionCode,
      async (actions: typeof import("./actions")) =>
        await actions.updatePromotionCodeAction(
          null,
          rowFormData({
            ends_at: "",
            max_redemptions: "50",
            max_redemptions_per_reader: "",
            starts_at: "",
          })
        ),
    ],
    [
      "setPromotionCodePausedAction",
      mockSetPromotionCodePaused,
      async (actions: typeof import("./actions")) =>
        await actions.setPromotionCodePausedAction(
          null,
          rowFormData({ paused: "1" })
        ),
    ],
    [
      "deletePromotionCodeAction",
      mockDeletePromotionCode,
      async (actions: typeof import("./actions")) =>
        await actions.deletePromotionCodeAction(null, rowFormData()),
    ],
  ] as const)(
    "%s answers the refusal and leaves the list as it was",
    async (_name, write, run) => {
      write.mockResolvedValueOnce(refusal);

      await expect(run(await import("./actions"))).resolves.toEqual(refusal);

      expect(write).toHaveBeenCalledOnce();
      expect(mockUpdateTag).not.toHaveBeenCalled();
      expect(mockRedirect).not.toHaveBeenCalled();
    }
  );
});

describe("a write the request may not make", () => {
  const writes = [
    [
      "createPromotionCodeAction",
      async (actions: typeof import("./actions")) =>
        await actions.createPromotionCodeAction(null, createFormData()),
    ],
    [
      "updatePromotionCodeAction",
      async (actions: typeof import("./actions")) =>
        await actions.updatePromotionCodeAction(
          null,
          rowFormData({
            ends_at: "",
            max_redemptions: "50",
            max_redemptions_per_reader: "",
            starts_at: "",
          })
        ),
    ],
    [
      "setPromotionCodePausedAction",
      async (actions: typeof import("./actions")) =>
        await actions.setPromotionCodePausedAction(
          null,
          rowFormData({ paused: "1" })
        ),
    ],
    [
      "deletePromotionCodeAction",
      async (actions: typeof import("./actions")) =>
        await actions.deletePromotionCodeAction(null, rowFormData()),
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
      expect(mockRedirect).not.toHaveBeenCalled();
    }
  );

  it.each(writes)(
    "%s goes to sign-in for a request without a session",
    async (_name, run) => {
      await endSessionOnce(mockGetAccessToken, mockRedirect);

      await expectSignInRedirect(run(await import("./actions")));

      expectNothingSent();
    }
  );
});
