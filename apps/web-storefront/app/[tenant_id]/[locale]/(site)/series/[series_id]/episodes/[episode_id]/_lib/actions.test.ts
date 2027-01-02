import {
  Code,
  ConnectError,
  ErrorInfoSchema,
} from "@publira/api-client/errors";
import {
  PromotionCodeQuote_Refusal,
  StartEpisodeCheckoutRequest_Client,
} from "@publira/api-client/public/catalog";
import { ClientSurface, PurchaseKind } from "@publira/api-client/public/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  endedSessionError,
  runRealSessionReauthOnce,
} from "#lib/auth-session.testing";

const {
  mockAssertSameOrigin,
  mockGetTenantSiteInfo,
  mockPayEpisodeWithCoins,
  mockPreviewPromotionCode,
  mockRedirect,
  mockRequirePublicSession,
  mockStartEpisodeCheckout,
  mockStartTipCheckout,
  mockUpdateTag,
  mockUseTicket,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockGetTenantSiteInfo: vi.fn(),
  mockPayEpisodeWithCoins: vi.fn(),
  mockPreviewPromotionCode: vi.fn(),
  mockRedirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
  mockRequirePublicSession: vi.fn(),
  mockStartEpisodeCheckout: vi.fn(),
  mockStartTipCheckout: vi.fn(),
  mockUpdateTag: vi.fn(),
  mockUseTicket: vi.fn(),
}));

const mockWithPublicSessionReauth = await vi.hoisted(async () => {
  const { createSessionReauthMock } = await import("#lib/auth-session.testing");

  return createSessionReauthMock();
});

vi.mock("next/headers", () => ({ cookies: () => ({ get: vi.fn() }) }));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

vi.mock("next/cache", () => ({ updateTag: mockUpdateTag }));

vi.mock("#lib/api-client", () => ({
  apiClient: {
    coin: { payEpisodeWithCoins: mockPayEpisodeWithCoins },
    purchase: {
      previewPromotionCode: mockPreviewPromotionCode,
      startEpisodeCheckout: mockStartEpisodeCheckout,
      startTipCheckout: mockStartTipCheckout,
    },
    waitFree: { useTicket: mockUseTicket },
  },
  buildSessionHeaders: (accessToken: string) => ({
    headers: { Authorization: `Bearer ${accessToken}` },
  }),
}));

vi.mock("#lib/auth-session", () => ({
  requirePublicSession: mockRequirePublicSession,
  withPublicSessionReauth: mockWithPublicSessionReauth,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/session", () => ({
  resolveAccessToken: () => Promise.resolve("access-token"),
}));

vi.mock("#lib/tenant", () => ({
  getTenantDefaultLocale: () => "en",
  getTenantSiteInfo: mockGetTenantSiteInfo,
}));

vi.mock("#lib/tenant-locale-path", () => ({
  tenantLocalePath: (_tenantId: string | null, locale: string, path: string) =>
    Promise.resolve(`/${locale}${path === "/" ? "" : path}`),
}));

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const episodeId = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

const checkoutForm = (): FormData => {
  const data = new FormData();
  data.set("episodeId", episodeId);
  data.set("episodePublicId", "EpisodeAAAA1");
  data.set("locale", "en");
  data.set("seriesPublicId", "SeriesAAAAA1");
  data.set("tenantId", tenantId);

  return data;
};

const promotionCodeRefusal = (reason: string) =>
  new ConnectError(
    "promotion code refused",
    Code.FailedPrecondition,
    undefined,
    [{ desc: ErrorInfoSchema, value: { domain: "publira", reason } }]
  );

describe("startEpisodeCheckoutAction", () => {
  beforeEach(() => {
    mockGetTenantSiteInfo.mockResolvedValue({ acceptsPayments: true });
    mockRequirePublicSession.mockResolvedValue("session-token");
  });

  it("sends the reader to Stripe with the URL the server answered", async () => {
    mockStartEpisodeCheckout.mockResolvedValueOnce({
      checkoutUrl: "https://checkout.stripe.test/session",
    });

    const { startEpisodeCheckoutAction } = await import("./actions");

    await expect(startEpisodeCheckoutAction(checkoutForm())).rejects.toThrow(
      "NEXT_REDIRECT:https://checkout.stripe.test/session"
    );
    expect(mockStartEpisodeCheckout.mock.calls[0]?.[0]).toEqual({
      episodeId,
      kind: PurchaseKind.PURCHASE,
      locale: "en",
      promotionCode: "",
      provider: "",
      client: StartEpisodeCheckoutRequest_Client.WEB,
      surface: ClientSurface.WEB,
      tenant: { tenantId },
    });
  });

  it("sends the checkout to the provider the reader chose", async () => {
    mockStartEpisodeCheckout.mockResolvedValueOnce({
      checkoutUrl: "https://pay.jp.test/session",
    });
    const form = checkoutForm();
    form.set("provider", "payjp");

    const { startEpisodeCheckoutAction } = await import("./actions");

    await expect(startEpisodeCheckoutAction(form)).rejects.toThrow(
      "NEXT_REDIRECT:https://pay.jp.test/session"
    );
    expect(mockStartEpisodeCheckout.mock.calls[0]?.[0]).toMatchObject({
      provider: "payjp",
    });
  });

  it("starts the checkout for the sale the reader chose", async () => {
    mockStartEpisodeCheckout.mockResolvedValue({
      checkoutUrl: "https://checkout.stripe.test/session",
    });
    const rental = checkoutForm();
    rental.set("kind", "rental");
    const purchase = checkoutForm();
    purchase.set("kind", "purchase");

    const { startEpisodeCheckoutAction } = await import("./actions");

    await expect(startEpisodeCheckoutAction(rental)).rejects.toThrow(
      "NEXT_REDIRECT:https://checkout.stripe.test/session"
    );
    await expect(startEpisodeCheckoutAction(purchase)).rejects.toThrow(
      "NEXT_REDIRECT:https://checkout.stripe.test/session"
    );
    expect(mockStartEpisodeCheckout.mock.calls[0]?.[0]).toMatchObject({
      kind: PurchaseKind.RENTAL,
    });
    expect(mockStartEpisodeCheckout.mock.calls[1]?.[0]).toMatchObject({
      kind: PurchaseKind.PURCHASE,
    });
  });

  it("starts no checkout for a sale the episode does not have", async () => {
    const form = checkoutForm();
    form.set("kind", "volume");

    const { startEpisodeCheckoutAction } = await import("./actions");

    await expect(startEpisodeCheckoutAction(form)).rejects.toThrow(
      new Error(
        "NEXT_REDIRECT:/en/series/SeriesAAAAA1/episodes/EpisodeAAAA1?checkout=error"
      )
    );
    expect(mockStartEpisodeCheckout).not.toHaveBeenCalled();
  });

  it.each([
    ["takes no payments", { acceptsPayments: false }],
    ["could not be read", null],
  ])(
    "returns the reader to the episode before asking them to sign in when the site %s",
    async (_, tenant) => {
      mockGetTenantSiteInfo.mockResolvedValueOnce(tenant);

      const { startEpisodeCheckoutAction } = await import("./actions");

      await expect(startEpisodeCheckoutAction(checkoutForm())).rejects.toThrow(
        new Error("NEXT_REDIRECT:/en/series/SeriesAAAAA1/episodes/EpisodeAAAA1")
      );
      expect(mockRequirePublicSession).not.toHaveBeenCalled();
      expect(mockStartEpisodeCheckout).not.toHaveBeenCalled();
    }
  );

  it.each(["episodePublicId", "seriesPublicId"])(
    "refuses a %s that would lead the redirect elsewhere",
    async (field) => {
      const { startEpisodeCheckoutAction } = await import("./actions");
      const data = checkoutForm();
      data.set(field, "../settings");

      await expect(startEpisodeCheckoutAction(data)).rejects.toThrow(
        new Error("NEXT_REDIRECT:/en")
      );
      expect(mockRequirePublicSession).not.toHaveBeenCalled();
      expect(mockStartEpisodeCheckout).not.toHaveBeenCalled();
    }
  );

  it("returns the reader to the episode when they still hold the rental", async () => {
    mockStartEpisodeCheckout.mockRejectedValueOnce(
      new ConnectError("rental is still active", Code.AlreadyExists)
    );
    const form = checkoutForm();
    form.set("kind", "rental");

    const { startEpisodeCheckoutAction } = await import("./actions");

    await expect(startEpisodeCheckoutAction(form)).rejects.toThrow(
      "NEXT_REDIRECT:/en/series/SeriesAAAAA1/episodes/EpisodeAAAA1"
    );
  });

  it("returns the reader to the episode when the web may not sell it", async () => {
    mockStartEpisodeCheckout.mockRejectedValueOnce(
      new ConnectError(
        "episode is not sold on this surface",
        Code.FailedPrecondition
      )
    );

    const { startEpisodeCheckoutAction } = await import("./actions");

    await expect(startEpisodeCheckoutAction(checkoutForm())).rejects.toThrow(
      "NEXT_REDIRECT:/en/series/SeriesAAAAA1/episodes/EpisodeAAAA1"
    );
  });

  it("carries the applied promotion code into the checkout", async () => {
    mockStartEpisodeCheckout.mockResolvedValueOnce({
      checkoutUrl: "https://checkout.stripe.test/session",
    });
    const form = checkoutForm();
    form.set("promotionCode", " SPRING10 ");

    const { startEpisodeCheckoutAction } = await import("./actions");

    await expect(startEpisodeCheckoutAction(form)).rejects.toThrow(
      "NEXT_REDIRECT:https://checkout.stripe.test/session"
    );
    expect(mockStartEpisodeCheckout.mock.calls[0]?.[0]).toMatchObject({
      promotionCode: "SPRING10",
    });
    // A code that takes the whole price off records the purchase at once.
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${tenantId}:reader-access`
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${tenantId}:purchases`);
  });

  it("returns a code that stopped applying to the gate, which words why", async () => {
    mockStartEpisodeCheckout.mockRejectedValueOnce(
      promotionCodeRefusal("PROMOTION_CODE_EXHAUSTED")
    );
    const form = checkoutForm();
    form.set("promotionCode", "SPRING10");

    const { startEpisodeCheckoutAction } = await import("./actions");

    await expect(startEpisodeCheckoutAction(form)).rejects.toThrow(
      "NEXT_REDIRECT:/en/series/SeriesAAAAA1/episodes/EpisodeAAAA1?promotion_code=SPRING10"
    );
  });

  it.each([
    [
      "whose session was rejected to sign in",
      endedSessionError(),
      "/login?returnTo=%2Fseries%2FSeriesAAAAA1%2Fepisodes%2FEpisodeAAAA1&reason=session_revoked",
    ],
    [
      "who owes the terms an agreement to give it",
      new ConnectError("agree first", Code.FailedPrecondition, undefined, [
        {
          desc: ErrorInfoSchema,
          value: { domain: "publira", reason: "LEGAL_PAGE_AGREEMENT_REQUIRED" },
        },
      ]),
      "/settings/agreement?returnTo=%2Fseries%2FSeriesAAAAA1%2Fepisodes%2FEpisodeAAAA1",
    ],
  ])("sends a reader %s and back to the episode", async (_, cause, path) => {
    mockStartEpisodeCheckout.mockRejectedValueOnce(cause);
    await runRealSessionReauthOnce(mockWithPublicSessionReauth);

    const { startEpisodeCheckoutAction } = await import("./actions");

    await expect(startEpisodeCheckoutAction(checkoutForm())).rejects.toThrow(
      new Error(`NEXT_REDIRECT:${path}`)
    );
  });

  it("reports a checkout that could not start", async () => {
    mockStartEpisodeCheckout.mockRejectedValueOnce(
      new ConnectError("failed to start checkout", Code.Unavailable)
    );

    const { startEpisodeCheckoutAction } = await import("./actions");

    await expect(startEpisodeCheckoutAction(checkoutForm())).rejects.toThrow(
      "NEXT_REDIRECT:/en/series/SeriesAAAAA1/episodes/EpisodeAAAA1?checkout=error"
    );
  });

  it("Report a checkout the server answered no URL for", async () => {
    mockStartEpisodeCheckout.mockResolvedValueOnce({ checkoutUrl: " " });

    const { startEpisodeCheckoutAction } = await import("./actions");

    await expect(startEpisodeCheckoutAction(checkoutForm())).rejects.toThrow(
      "NEXT_REDIRECT:/en/series/SeriesAAAAA1/episodes/EpisodeAAAA1?checkout=error"
    );
  });
});

const tipForm = (amount = "300"): FormData => {
  const data = checkoutForm();
  data.set("amount", amount);

  return data;
};

describe("startTipCheckoutAction", () => {
  beforeEach(() => {
    mockGetTenantSiteInfo.mockResolvedValue({ acceptsPayments: true });
    mockRequirePublicSession.mockResolvedValue("session-token");
  });

  it("sends the reader to the checkout of the amount they pressed", async () => {
    mockStartTipCheckout.mockResolvedValueOnce({
      checkoutUrl: "https://checkout.stripe.test/tip",
    });

    const { startTipCheckoutAction } = await import("./actions");

    await expect(startTipCheckoutAction(tipForm())).rejects.toThrow(
      "NEXT_REDIRECT:https://checkout.stripe.test/tip"
    );
    expect(mockStartTipCheckout).toHaveBeenCalledWith(
      {
        episodeId,
        amount: 300,
        client: StartEpisodeCheckoutRequest_Client.WEB,
        surface: ClientSurface.WEB,
        locale: "en",
        provider: "",
        tenant: { tenantId },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("sends the tip to the provider the reader chose", async () => {
    mockStartTipCheckout.mockResolvedValueOnce({
      checkoutUrl: "https://pay.jp.test/tip",
    });
    const form = tipForm();
    form.set("provider", "payjp");

    const { startTipCheckoutAction } = await import("./actions");

    await expect(startTipCheckoutAction(form)).rejects.toThrow(
      "NEXT_REDIRECT:https://pay.jp.test/tip"
    );
    expect(mockStartTipCheckout.mock.calls[0]?.[0]).toMatchObject({
      provider: "payjp",
    });
  });

  it.each(["", "0", "-100", "12.5", "abc"])(
    "refuses a crafted amount of %j before reaching the API",
    async (amount) => {
      const { startTipCheckoutAction } = await import("./actions");

      await expect(startTipCheckoutAction(tipForm(amount))).rejects.toThrow(
        new Error(
          "NEXT_REDIRECT:/en/series/SeriesAAAAA1/episodes/EpisodeAAAA1?tip=error"
        )
      );
      expect(mockStartTipCheckout).not.toHaveBeenCalled();
    }
  );

  it.each([
    ["takes no payments", { acceptsPayments: false }],
    ["could not be read", null],
  ])(
    "returns the reader to the episode before asking them to sign in when the site %s",
    async (_, tenant) => {
      mockGetTenantSiteInfo.mockResolvedValueOnce(tenant);

      const { startTipCheckoutAction } = await import("./actions");

      await expect(startTipCheckoutAction(tipForm())).rejects.toThrow(
        new Error("NEXT_REDIRECT:/en/series/SeriesAAAAA1/episodes/EpisodeAAAA1")
      );
      expect(mockRequirePublicSession).not.toHaveBeenCalled();
      expect(mockStartTipCheckout).not.toHaveBeenCalled();
    }
  );

  it("sends a reader whose session was rejected to sign in and back", async () => {
    mockStartTipCheckout.mockRejectedValueOnce(endedSessionError());
    await runRealSessionReauthOnce(mockWithPublicSessionReauth);

    const { startTipCheckoutAction } = await import("./actions");

    await expect(startTipCheckoutAction(tipForm())).rejects.toThrow(
      "NEXT_REDIRECT:/login?returnTo=%2Fseries%2FSeriesAAAAA1%2Fepisodes%2FEpisodeAAAA1&reason=session_revoked"
    );
  });

  it.each([
    ["an amount the tenant no longer takes", Code.InvalidArgument],
    ["a tenant that stopped taking tips", Code.FailedPrecondition],
    ["an episode no longer published", Code.NotFound],
  ])(
    "says the tip did not start, and drops the series' read outdated by %s",
    async (_, code) => {
      mockStartTipCheckout.mockRejectedValueOnce(new ConnectError("no", code));

      const { startTipCheckoutAction } = await import("./actions");

      await expect(startTipCheckoutAction(tipForm())).rejects.toThrow(
        "NEXT_REDIRECT:/en/series/SeriesAAAAA1/episodes/EpisodeAAAA1?tip=error"
      );
      expect(mockUpdateTag).toHaveBeenCalledWith(
        `tenant:${tenantId}:series:SeriesAAAAA1`
      );
      expect(mockUpdateTag).not.toHaveBeenCalledWith(
        `tenant:${tenantId}:series:detail`
      );
    }
  );

  it.each([
    ["a reader the episode credits", Code.PermissionDenied],
    ["too many attempts", Code.ResourceExhausted],
    ["an API out of reach", Code.Unavailable],
  ])("says the tip did not start for %s", async (_, code) => {
    mockStartTipCheckout.mockRejectedValueOnce(new ConnectError("no", code));

    const { startTipCheckoutAction } = await import("./actions");

    await expect(startTipCheckoutAction(tipForm())).rejects.toThrow(
      "NEXT_REDIRECT:/en/series/SeriesAAAAA1/episodes/EpisodeAAAA1?tip=error"
    );
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("says the tip did not start when the API answers no URL", async () => {
    mockStartTipCheckout.mockResolvedValueOnce({ checkoutUrl: " " });

    const { startTipCheckoutAction } = await import("./actions");

    await expect(startTipCheckoutAction(tipForm())).rejects.toThrow(
      "NEXT_REDIRECT:/en/series/SeriesAAAAA1/episodes/EpisodeAAAA1?tip=error"
    );
  });

  it("lets a failure nothing classifies reach the error boundary", async () => {
    mockStartTipCheckout.mockRejectedValueOnce(
      new ConnectError("bug", Code.Internal)
    );

    const { startTipCheckoutAction } = await import("./actions");

    await expect(startTipCheckoutAction(tipForm())).rejects.toThrow("bug");
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});

describe("openWithWaitFreeTicketAction", () => {
  beforeEach(() => {
    mockRequirePublicSession.mockResolvedValue("session-token");
  });

  it("spends no ticket on a form without the episode's ID and says so on the episode", async () => {
    const form = checkoutForm();
    form.delete("episodeId");

    const { openWithWaitFreeTicketAction } = await import("./actions");

    await expect(openWithWaitFreeTicketAction(form)).rejects.toThrow(
      new Error(
        "NEXT_REDIRECT:/en/series/SeriesAAAAA1/episodes/EpisodeAAAA1?wait_free=error"
      )
    );
    expect(mockRequirePublicSession).not.toHaveBeenCalled();
    expect(mockUseTicket).not.toHaveBeenCalled();
  });

  it("spends the ticket and brings the reader back to the episode, which says what it gave them", async () => {
    mockUseTicket.mockResolvedValueOnce({
      nextAvailableAt: "2026-10-06T11:00:00Z",
      ticket: { episodeId, expiresAt: "2026-10-08T12:00:00Z" },
    });

    const { openWithWaitFreeTicketAction } = await import("./actions");

    await expect(openWithWaitFreeTicketAction(checkoutForm())).rejects.toThrow(
      new Error(
        "NEXT_REDIRECT:/en/series/SeriesAAAAA1/episodes/EpisodeAAAA1?wait_free=used"
      )
    );
    expect(mockUseTicket).toHaveBeenCalledWith(
      {
        episodeId,
        surface: ClientSurface.WEB,
        tenant: { tenantId },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${tenantId}:reader-access`
    );
  });

  it.each([
    ["an episode already open", Code.AlreadyExists],
    ["a ticket that is not ready", Code.FailedPrecondition],
    ["an age the reader has not proved", Code.PermissionDenied],
  ])("returns to the episode, which words %s itself", async (_, code) => {
    mockUseTicket.mockRejectedValueOnce(new ConnectError("refused", code));

    const { openWithWaitFreeTicketAction } = await import("./actions");

    await expect(openWithWaitFreeTicketAction(checkoutForm())).rejects.toThrow(
      new Error("NEXT_REDIRECT:/en/series/SeriesAAAAA1/episodes/EpisodeAAAA1")
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${tenantId}:reader-access`
    );
  });

  it.each([
    ["too many attempts", Code.ResourceExhausted],
    ["an API out of reach", Code.Unavailable],
  ])("reports a ticket that could not be used for %s", async (_, code) => {
    mockUseTicket.mockRejectedValueOnce(new ConnectError("failed", code));

    const { openWithWaitFreeTicketAction } = await import("./actions");

    await expect(openWithWaitFreeTicketAction(checkoutForm())).rejects.toThrow(
      "NEXT_REDIRECT:/en/series/SeriesAAAAA1/episodes/EpisodeAAAA1?wait_free=error"
    );
  });

  it("sends a reader whose session was rejected to sign in again", async () => {
    mockUseTicket.mockRejectedValueOnce(endedSessionError());
    await runRealSessionReauthOnce(mockWithPublicSessionReauth);

    const { openWithWaitFreeTicketAction } = await import("./actions");

    await expect(openWithWaitFreeTicketAction(checkoutForm())).rejects.toThrow(
      "NEXT_REDIRECT:/login?returnTo=%2Fseries%2FSeriesAAAAA1%2Fepisodes%2FEpisodeAAAA1&reason=session_revoked"
    );
  });

  it("lets a failure nothing classifies reach the error boundary", async () => {
    mockUseTicket.mockRejectedValueOnce(new ConnectError("bug", Code.Internal));

    const { openWithWaitFreeTicketAction } = await import("./actions");

    await expect(openWithWaitFreeTicketAction(checkoutForm())).rejects.toThrow(
      "bug"
    );
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});

const coinPaymentForm = (): FormData => {
  const data = checkoutForm();
  data.set("coins", "300");
  data.set("idempotencyKey", "payment-key");

  return data;
};

const coinPriceChanged = () =>
  new ConnectError("price changed", Code.FailedPrecondition, undefined, [
    {
      desc: ErrorInfoSchema,
      value: {
        domain: "publira",
        metadata: { coin_price: "320" },
        reason: "COIN_PRICE_CHANGED",
      },
    },
  ]);

describe("payEpisodeWithCoinsAction", () => {
  beforeEach(() => {
    mockRequirePublicSession.mockResolvedValue("session-token");
  });

  it("spends the coins the gate showed and brings the reader back to the episode", async () => {
    mockPayEpisodeWithCoins.mockResolvedValueOnce({});

    const { payEpisodeWithCoinsAction } = await import("./actions");

    await expect(payEpisodeWithCoinsAction(coinPaymentForm())).rejects.toThrow(
      "NEXT_REDIRECT:/en/series/SeriesAAAAA1/episodes/EpisodeAAAA1"
    );
    expect(mockPayEpisodeWithCoins).toHaveBeenCalledWith(
      {
        episodeId,
        coins: 300,
        idempotencyKey: "payment-key",
        kind: PurchaseKind.PURCHASE,
        locale: "en",
        surface: ClientSurface.WEB,
        tenant: { tenantId },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${tenantId}:reader-access`
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(`tenant:${tenantId}:purchases`);
  });

  it("pays for a rental with the rental's coin price", async () => {
    mockPayEpisodeWithCoins.mockResolvedValueOnce({});
    const form = coinPaymentForm();
    form.set("kind", "rental");

    const { payEpisodeWithCoinsAction } = await import("./actions");

    await expect(payEpisodeWithCoinsAction(form)).rejects.toThrow(
      new Error("NEXT_REDIRECT:/en/series/SeriesAAAAA1/episodes/EpisodeAAAA1")
    );
    expect(mockPayEpisodeWithCoins.mock.calls[0]?.[0]).toMatchObject({
      kind: PurchaseKind.RENTAL,
    });
  });

  it("spends nothing on a form without a price", async () => {
    const form = coinPaymentForm();
    form.delete("coins");

    const { payEpisodeWithCoinsAction } = await import("./actions");

    await expect(payEpisodeWithCoinsAction(form)).rejects.toThrow(
      new Error(
        "NEXT_REDIRECT:/en/series/SeriesAAAAA1/episodes/EpisodeAAAA1?coins=pay_error"
      )
    );
    expect(mockPayEpisodeWithCoins).not.toHaveBeenCalled();
  });

  it("says so when the price changed after the gate showed it, and drops only that series' read", async () => {
    mockPayEpisodeWithCoins.mockRejectedValueOnce(coinPriceChanged());

    const { payEpisodeWithCoinsAction } = await import("./actions");

    await expect(payEpisodeWithCoinsAction(coinPaymentForm())).rejects.toThrow(
      "NEXT_REDIRECT:/en/series/SeriesAAAAA1/episodes/EpisodeAAAA1?coins=price_changed"
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(
      `tenant:${tenantId}:series:SeriesAAAAA1`
    );
    expect(mockUpdateTag).not.toHaveBeenCalledWith(
      `tenant:${tenantId}:series:detail`
    );
  });

  it("returns the reader to the episode when the balance fell short", async () => {
    mockPayEpisodeWithCoins.mockRejectedValueOnce(
      new ConnectError("short", Code.FailedPrecondition)
    );

    const { payEpisodeWithCoinsAction } = await import("./actions");

    await expect(payEpisodeWithCoinsAction(coinPaymentForm())).rejects.toThrow(
      "NEXT_REDIRECT:/en/series/SeriesAAAAA1/episodes/EpisodeAAAA1"
    );
    expect(mockRedirect).toHaveBeenLastCalledWith(
      "/en/series/SeriesAAAAA1/episodes/EpisodeAAAA1"
    );
  });

  it("reports a payment that could not be made", async () => {
    mockPayEpisodeWithCoins.mockRejectedValueOnce(
      new ConnectError("too many", Code.ResourceExhausted)
    );

    const { payEpisodeWithCoinsAction } = await import("./actions");

    await expect(payEpisodeWithCoinsAction(coinPaymentForm())).rejects.toThrow(
      "NEXT_REDIRECT:/en/series/SeriesAAAAA1/episodes/EpisodeAAAA1?coins=pay_error"
    );
  });

  it("sends a reader whose session was rejected to sign in again", async () => {
    mockPayEpisodeWithCoins.mockRejectedValueOnce(endedSessionError());
    await runRealSessionReauthOnce(mockWithPublicSessionReauth);

    const { payEpisodeWithCoinsAction } = await import("./actions");

    await expect(payEpisodeWithCoinsAction(coinPaymentForm())).rejects.toThrow(
      "NEXT_REDIRECT:/login?returnTo=%2Fseries%2FSeriesAAAAA1%2Fepisodes%2FEpisodeAAAA1&reason=session_revoked"
    );
  });

  it("lets a failure nothing classifies reach the error boundary", async () => {
    mockPayEpisodeWithCoins.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    const { payEpisodeWithCoinsAction } = await import("./actions");

    await expect(payEpisodeWithCoinsAction(coinPaymentForm())).rejects.toThrow(
      "boom"
    );
  });
});

const quoted = (quote: {
  listPrice: number;
  price: number;
  refusal?: PromotionCodeQuote_Refusal;
}) => ({ refusal: PromotionCodeQuote_Refusal.UNSPECIFIED, ...quote });

const promotionCodeForm = (code: string, kinds = ["purchase"]): FormData => {
  const data = checkoutForm();
  data.set("promotionCode", code);

  for (const kind of kinds) {
    data.append("kinds", kind);
  }

  return data;
};

describe("applyEpisodePromotionCodeAction", () => {
  beforeEach(() => {
    mockRequirePublicSession.mockResolvedValue("session-token");
  });

  it("quotes nothing for a form that names no sale and returns to the episode", async () => {
    const { applyEpisodePromotionCodeAction } = await import("./actions");

    await expect(
      applyEpisodePromotionCodeAction(
        { kind: "none" },
        promotionCodeForm("SPRING10", [])
      )
    ).rejects.toThrow(
      new Error("NEXT_REDIRECT:/en/series/SeriesAAAAA1/episodes/EpisodeAAAA1")
    );
    expect(mockRequirePublicSession).not.toHaveBeenCalled();
    expect(mockPreviewPromotionCode).not.toHaveBeenCalled();
  });

  it("quotes the code against each sale the gate offers", async () => {
    mockPreviewPromotionCode.mockResolvedValueOnce({
      quotes: [
        quoted({ listPrice: 300, price: 240 }),
        quoted({ listPrice: 100, price: 80 }),
      ],
    });

    const { applyEpisodePromotionCodeAction } = await import("./actions");

    await expect(
      applyEpisodePromotionCodeAction(
        { kind: "none" },
        promotionCodeForm("spring10", ["purchase", "rental"])
      )
    ).resolves.toEqual({
      code: "spring10",
      kind: "applied",
      quotes: {
        purchase: { listPrice: 300, price: 240 },
        rental: { listPrice: 100, price: 80 },
      },
    });
    expect(mockPreviewPromotionCode).toHaveBeenCalledOnce();
    expect(mockPreviewPromotionCode.mock.calls[0]?.[0]).toEqual({
      code: "spring10",
      sales: [
        { episodeId, kind: PurchaseKind.PURCHASE },
        { episodeId, kind: PurchaseKind.RENTAL },
      ],
      client: StartEpisodeCheckoutRequest_Client.WEB,
      surface: ClientSurface.WEB,
      tenant: { tenantId },
    });
  });

  it("leaves a sale the code does not apply to at its price", async () => {
    mockPreviewPromotionCode.mockResolvedValueOnce({
      quotes: [
        quoted({ listPrice: 300, price: 240 }),
        quoted({
          listPrice: 100,
          price: 100,
          refusal: PromotionCodeQuote_Refusal.NOT_APPLICABLE,
        }),
      ],
    });

    const { applyEpisodePromotionCodeAction } = await import("./actions");

    await expect(
      applyEpisodePromotionCodeAction(
        { kind: "none" },
        promotionCodeForm("SPRING10", ["purchase", "rental"])
      )
    ).resolves.toEqual({
      code: "SPRING10",
      kind: "applied",
      quotes: { purchase: { listPrice: 300, price: 240 } },
    });
  });

  it.each([
    PromotionCodeQuote_Refusal.NOT_APPLICABLE,
    PromotionCodeQuote_Refusal.NOT_SOLD,
    PromotionCodeQuote_Refusal.HELD,
    PromotionCodeQuote_Refusal.READER_CREDITED,
  ])(
    "says the code does not apply when every sale refuses it (%s)",
    async (refusal) => {
      mockPreviewPromotionCode.mockResolvedValueOnce({
        quotes: [quoted({ listPrice: 300, price: 300, refusal })],
      });

      const { applyEpisodePromotionCodeAction } = await import("./actions");

      await expect(
        applyEpisodePromotionCodeAction(
          { kind: "none" },
          promotionCodeForm("SPRING10")
        )
      ).resolves.toEqual({
        code: "SPRING10",
        kind: "refused",
        reason: "not_applicable",
      });
    }
  );

  it.each([
    ["PROMOTION_CODE_INVALID", "invalid"],
    ["PROMOTION_CODE_EXPIRED", "expired"],
    ["PROMOTION_CODE_EXHAUSTED", "exhausted"],
    ["PROMOTION_CODE_ALREADY_REDEEMED", "already_redeemed"],
  ])("words the refusal %s as %s", async (reason, refusal) => {
    mockPreviewPromotionCode.mockRejectedValueOnce(
      promotionCodeRefusal(reason)
    );

    const { applyEpisodePromotionCodeAction } = await import("./actions");

    await expect(
      applyEpisodePromotionCodeAction(
        { kind: "none" },
        promotionCodeForm("SPRING10")
      )
    ).resolves.toEqual({ code: "SPRING10", kind: "refused", reason: refusal });
  });

  it("asks a reader past their allowance to wait", async () => {
    mockPreviewPromotionCode.mockRejectedValueOnce(
      new ConnectError("too many attempts", Code.ResourceExhausted)
    );

    const { applyEpisodePromotionCodeAction } = await import("./actions");

    await expect(
      applyEpisodePromotionCodeAction(
        { kind: "none" },
        promotionCodeForm("SPRING10")
      )
    ).resolves.toEqual({
      code: "SPRING10",
      kind: "refused",
      reason: "rate_limited",
    });
  });

  it("refuses a code no tenant could hold without spending a lookup", async () => {
    const { applyEpisodePromotionCodeAction } = await import("./actions");

    await expect(
      applyEpisodePromotionCodeAction(
        { kind: "none" },
        promotionCodeForm("SPRING-10")
      )
    ).resolves.toEqual({
      code: "SPRING-10",
      kind: "refused",
      reason: "invalid",
    });
    expect(mockPreviewPromotionCode).not.toHaveBeenCalled();
  });

  it("takes the code off when the field is emptied", async () => {
    const { applyEpisodePromotionCodeAction } = await import("./actions");

    await expect(
      applyEpisodePromotionCodeAction(
        { code: "SPRING10", kind: "refused", reason: "invalid" },
        promotionCodeForm("  ")
      )
    ).resolves.toEqual({ kind: "none" });
    expect(mockPreviewPromotionCode).not.toHaveBeenCalled();
  });

  it("sends a reader whose session ended to sign in", async () => {
    mockPreviewPromotionCode.mockRejectedValueOnce(endedSessionError());
    await runRealSessionReauthOnce(mockWithPublicSessionReauth);

    const { applyEpisodePromotionCodeAction } = await import("./actions");

    await expect(
      applyEpisodePromotionCodeAction(
        { kind: "none" },
        promotionCodeForm("SPRING10")
      )
    ).rejects.toThrow(
      "NEXT_REDIRECT:/login?returnTo=%2Fseries%2FSeriesAAAAA1%2Fepisodes%2FEpisodeAAAA1&reason=session_revoked"
    );
  });
});

describe("a request from another origin", () => {
  beforeEach(() => {
    mockGetTenantSiteInfo.mockResolvedValue({ acceptsPayments: true });
    mockRequirePublicSession.mockResolvedValue("session-token");
    mockStartEpisodeCheckout.mockResolvedValue({
      checkoutUrl: "https://checkout.stripe.test/session",
    });
    mockStartTipCheckout.mockResolvedValue({
      checkoutUrl: "https://checkout.stripe.test/tip",
    });
    mockUseTicket.mockResolvedValue({});
    mockPayEpisodeWithCoins.mockResolvedValue({});
    mockPreviewPromotionCode.mockResolvedValue({
      quotes: [quoted({ listPrice: 300, price: 240 })],
    });
  });

  it.each([
    [
      "startEpisodeCheckoutAction",
      async () => {
        const form = checkoutForm();
        form.set("promotionCode", "SPRING10");
        const { startEpisodeCheckoutAction } = await import("./actions");

        return startEpisodeCheckoutAction(form);
      },
    ],
    [
      "applyEpisodePromotionCodeAction",
      async () => {
        const { applyEpisodePromotionCodeAction } = await import("./actions");

        return applyEpisodePromotionCodeAction(
          { kind: "none" },
          promotionCodeForm("SPRING10")
        );
      },
    ],
    [
      "startTipCheckoutAction",
      async () => {
        const { startTipCheckoutAction } = await import("./actions");

        return startTipCheckoutAction(tipForm());
      },
    ],
    [
      "openWithWaitFreeTicketAction",
      async () => {
        const { openWithWaitFreeTicketAction } = await import("./actions");

        return openWithWaitFreeTicketAction(checkoutForm());
      },
    ],
    [
      "payEpisodeWithCoinsAction",
      async () => {
        const { payEpisodeWithCoinsAction } = await import("./actions");

        return payEpisodeWithCoinsAction(coinPaymentForm());
      },
    ],
  ])("%s is refused before anything is sent", async (_name, run) => {
    mockAssertSameOrigin.mockRejectedValueOnce(
      new Error("cross-origin request")
    );

    await expect(run()).rejects.toThrow("cross-origin request");
    expect(mockGetTenantSiteInfo).not.toHaveBeenCalled();
    expect(mockRequirePublicSession).not.toHaveBeenCalled();
    expect(mockStartEpisodeCheckout).not.toHaveBeenCalled();
    expect(mockPreviewPromotionCode).not.toHaveBeenCalled();
    expect(mockStartTipCheckout).not.toHaveBeenCalled();
    expect(mockUseTicket).not.toHaveBeenCalled();
    expect(mockPayEpisodeWithCoins).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});
