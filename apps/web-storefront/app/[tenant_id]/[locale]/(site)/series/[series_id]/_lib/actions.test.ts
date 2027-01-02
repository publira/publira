import {
  Code,
  ConnectError,
  ErrorInfoSchema,
} from "@publira/api-client/errors";
import {
  PromotionCodeQuote_Refusal,
  StartEpisodeCheckoutRequest_Client,
} from "@publira/api-client/public/catalog";
import { ClientSurface } from "@publira/api-client/public/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  endedSessionError,
  runRealSessionReauthOnce,
} from "#lib/auth-session.testing";
import { readerAccessCacheTag } from "#lib/catalog";
import { purchasesCacheTag } from "#lib/purchases";

const {
  mockAssertSameOrigin,
  mockGetTenantSiteInfo,
  mockPreviewPromotionCode,
  mockRedirect,
  mockRequirePublicSession,
  mockStartSeriesRemainderCheckout,
  mockStartVolumeCheckout,
  mockUpdateTag,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockGetTenantSiteInfo: vi.fn(),
  mockPreviewPromotionCode: vi.fn(),
  mockRedirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
  mockRequirePublicSession: vi.fn(),
  mockStartSeriesRemainderCheckout: vi.fn(),
  mockStartVolumeCheckout: vi.fn(),
  mockUpdateTag: vi.fn(),
}));

const mockWithPublicSessionReauth = await vi.hoisted(async () => {
  const { createSessionReauthMock } = await import("#lib/auth-session.testing");

  return createSessionReauthMock();
});

vi.mock("next/cache", () => ({ updateTag: mockUpdateTag }));

vi.mock("next/headers", () => ({ cookies: () => ({ get: vi.fn() }) }));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

vi.mock("#lib/api-client", () => ({
  apiClient: {
    purchase: {
      previewPromotionCode: mockPreviewPromotionCode,
      startSeriesRemainderCheckout: mockStartSeriesRemainderCheckout,
      startVolumeCheckout: mockStartVolumeCheckout,
    },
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
const seriesId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const volumeId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const volumeForm = (): FormData => {
  const data = new FormData();
  data.set("locale", "en");
  data.set("seriesPublicId", "SeriesAAAAA1");
  data.set("tenantId", tenantId);
  data.set("volumeId", volumeId);

  return data;
};

const promotionCodeRefusal = (reason: string) =>
  new ConnectError(
    "promotion code refused",
    Code.FailedPrecondition,
    undefined,
    [{ desc: ErrorInfoSchema, value: { domain: "publira", reason } }]
  );

const quoted = (quote: {
  listPrice: number;
  price: number;
  refusal?: PromotionCodeQuote_Refusal;
}) => ({ refusal: PromotionCodeQuote_Refusal.UNSPECIFIED, ...quote });

const volumeCodeForm = (code: string, ...volumeIds: string[]): FormData => {
  const data = new FormData();
  data.set("locale", "en");
  data.set("promotionCode", code);
  data.set("seriesPublicId", "SeriesAAAAA1");
  data.set("tenantId", tenantId);

  for (const id of volumeIds) {
    data.append("volumeIds", id);
  }

  return data;
};

const remainderForm = (): FormData => {
  const data = new FormData();
  data.set("locale", "ja");
  data.set("seriesId", seriesId);
  data.set("seriesPublicId", "SeriesAAAAA1");
  data.set("tenantId", tenantId);

  return data;
};

beforeEach(() => {
  mockGetTenantSiteInfo.mockResolvedValue({ acceptsPayments: true });
  mockRequirePublicSession.mockResolvedValue("session-token");
});

describe("startVolumeCheckoutAction", () => {
  it("refuses a series public ID that would lead the redirect elsewhere", async () => {
    const { startVolumeCheckoutAction } = await import("./actions");
    const data = volumeForm();
    data.set("seriesPublicId", "../settings");

    await expect(startVolumeCheckoutAction(data)).rejects.toThrow(
      new Error("NEXT_REDIRECT:/en")
    );
    expect(mockRequirePublicSession).not.toHaveBeenCalled();
    expect(mockStartVolumeCheckout).not.toHaveBeenCalled();
  });

  it("sends the reader to the provider with the URL the server answered for the volume", async () => {
    mockStartVolumeCheckout.mockResolvedValueOnce({
      checkoutUrl: "https://checkout.stripe.test/volume",
    });

    const { startVolumeCheckoutAction } = await import("./actions");

    await expect(startVolumeCheckoutAction(volumeForm())).rejects.toThrow(
      "NEXT_REDIRECT:https://checkout.stripe.test/volume"
    );
    expect(mockStartVolumeCheckout).toHaveBeenCalledWith(
      {
        client: StartEpisodeCheckoutRequest_Client.WEB,
        promotionCode: "",
        provider: "",
        surface: ClientSurface.WEB,
        tenant: { tenantId },
        volumeId,
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("carries the code the section applied into the checkout", async () => {
    mockStartVolumeCheckout.mockResolvedValueOnce({
      checkoutUrl: "https://checkout.stripe.test/volume",
    });

    const form = volumeForm();
    form.set("promotionCode", "SPRING10");

    const { startVolumeCheckoutAction } = await import("./actions");

    await expect(startVolumeCheckoutAction(form)).rejects.toThrow(
      "NEXT_REDIRECT:https://checkout.stripe.test/volume"
    );
    expect(mockStartVolumeCheckout).toHaveBeenCalledWith(
      {
        promotionCode: "SPRING10",
        provider: "",
        client: StartEpisodeCheckoutRequest_Client.WEB,
        surface: ClientSurface.WEB,
        tenant: { tenantId },
        volumeId,
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(mockUpdateTag).toHaveBeenCalledWith(readerAccessCacheTag(tenantId));
    expect(mockUpdateTag).toHaveBeenCalledWith(purchasesCacheTag(tenantId));
  });

  it("sends the volume's checkout to the provider the reader chose", async () => {
    mockStartVolumeCheckout.mockResolvedValueOnce({
      checkoutUrl: "https://pay.jp.test/volume",
    });

    const form = volumeForm();
    form.set("provider", "payjp");

    const { startVolumeCheckoutAction } = await import("./actions");

    await expect(startVolumeCheckoutAction(form)).rejects.toThrow(
      "NEXT_REDIRECT:https://pay.jp.test/volume"
    );
    expect(mockStartVolumeCheckout.mock.calls[0]?.[0]).toMatchObject({
      provider: "payjp",
    });
  });

  it("brings a code that stopped applying back to the section to say why", async () => {
    mockStartVolumeCheckout.mockRejectedValueOnce(
      promotionCodeRefusal("PROMOTION_CODE_EXHAUSTED")
    );

    const form = volumeForm();
    form.set("promotionCode", "SPRING10");

    const { startVolumeCheckoutAction } = await import("./actions");

    await expect(startVolumeCheckoutAction(form)).rejects.toThrow(
      "NEXT_REDIRECT:/en/series/SeriesAAAAA1?promotion_code=SPRING10"
    );
  });

  it("starts no checkout for a volume the form does not name and says so on the series page", async () => {
    const form = volumeForm();
    form.set("volumeId", "VOLUME_001");

    const { startVolumeCheckoutAction } = await import("./actions");

    await expect(startVolumeCheckoutAction(form)).rejects.toThrow(
      new Error("NEXT_REDIRECT:/en/series/SeriesAAAAA1?checkout=error")
    );
    expect(mockStartVolumeCheckout).not.toHaveBeenCalled();
  });

  it.each([
    ["takes no payments", { acceptsPayments: false }],
    ["could not be read", null],
  ])(
    "returns the reader to the series page before asking them to sign in when the site %s",
    async (_, tenant) => {
      mockGetTenantSiteInfo.mockResolvedValueOnce(tenant);

      const { startVolumeCheckoutAction } = await import("./actions");

      await expect(startVolumeCheckoutAction(volumeForm())).rejects.toThrow(
        new Error("NEXT_REDIRECT:/en/series/SeriesAAAAA1")
      );
      expect(mockRequirePublicSession).not.toHaveBeenCalled();
      expect(mockStartVolumeCheckout).not.toHaveBeenCalled();
    }
  );

  it.each([
    ["a volume already bought", Code.AlreadyExists],
    ["a volume taken off sale", Code.NotFound],
    ["a tenant that cannot take payments right now", Code.FailedPrecondition],
  ])(
    "returns the reader to the series page, which words %s itself",
    async (_, code) => {
      mockStartVolumeCheckout.mockRejectedValueOnce(
        new ConnectError("refused", code)
      );

      const { startVolumeCheckoutAction } = await import("./actions");

      await expect(startVolumeCheckoutAction(volumeForm())).rejects.toThrow(
        "NEXT_REDIRECT:/en/series/SeriesAAAAA1"
      );
    }
  );

  it("sends a reader whose session was rejected to sign in and come back to the series", async () => {
    mockStartVolumeCheckout.mockRejectedValueOnce(endedSessionError());
    await runRealSessionReauthOnce(mockWithPublicSessionReauth);

    const { startVolumeCheckoutAction } = await import("./actions");

    await expect(startVolumeCheckoutAction(volumeForm())).rejects.toThrow(
      "NEXT_REDIRECT:/login?returnTo=%2Fseries%2FSeriesAAAAA1&reason=session_revoked"
    );
  });

  it("reports a checkout that could not start", async () => {
    mockStartVolumeCheckout.mockRejectedValueOnce(
      new ConnectError("failed to start checkout", Code.Unavailable)
    );

    const { startVolumeCheckoutAction } = await import("./actions");

    await expect(startVolumeCheckoutAction(volumeForm())).rejects.toThrow(
      "NEXT_REDIRECT:/en/series/SeriesAAAAA1?checkout=error"
    );
  });

  it("reports a checkout the server answered no URL for", async () => {
    mockStartVolumeCheckout.mockResolvedValueOnce({ checkoutUrl: " " });

    const { startVolumeCheckoutAction } = await import("./actions");

    await expect(startVolumeCheckoutAction(volumeForm())).rejects.toThrow(
      "NEXT_REDIRECT:/en/series/SeriesAAAAA1?checkout=error"
    );
  });

  it("lets a failure nothing classifies reach the error boundary", async () => {
    mockStartVolumeCheckout.mockRejectedValueOnce(
      new ConnectError("bug", Code.Internal)
    );

    const { startVolumeCheckoutAction } = await import("./actions");

    await expect(startVolumeCheckoutAction(volumeForm())).rejects.toThrow(
      "bug"
    );
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});

describe("startSeriesRemainderCheckoutAction", () => {
  it("starts no checkout for a series the form does not name and says so on its page", async () => {
    const form = remainderForm();
    form.set("seriesId", "SERIES_001");

    const { startSeriesRemainderCheckoutAction } = await import("./actions");

    await expect(startSeriesRemainderCheckoutAction(form)).rejects.toThrow(
      new Error("NEXT_REDIRECT:/ja/series/SeriesAAAAA1?checkout=error")
    );
    expect(mockRequirePublicSession).not.toHaveBeenCalled();
    expect(mockStartSeriesRemainderCheckout).not.toHaveBeenCalled();
  });

  it("starts the checkout of the rest of the series in the reader's language", async () => {
    mockStartSeriesRemainderCheckout.mockResolvedValueOnce({
      checkoutUrl: "https://checkout.stripe.test/remainder",
    });

    const { startSeriesRemainderCheckoutAction } = await import("./actions");

    await expect(
      startSeriesRemainderCheckoutAction(remainderForm())
    ).rejects.toThrow("NEXT_REDIRECT:https://checkout.stripe.test/remainder");
    expect(mockStartSeriesRemainderCheckout).toHaveBeenCalledWith(
      {
        seriesId,
        provider: "",
        client: StartEpisodeCheckoutRequest_Client.WEB,
        locale: "ja",
        surface: ClientSurface.WEB,
        tenant: { tenantId },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });

  it("sends the rest of the series to the provider the reader chose", async () => {
    mockStartSeriesRemainderCheckout.mockResolvedValueOnce({
      checkoutUrl: "https://pay.jp.test/remainder",
    });

    const form = remainderForm();
    form.set("provider", "payjp");

    const { startSeriesRemainderCheckoutAction } = await import("./actions");

    await expect(startSeriesRemainderCheckoutAction(form)).rejects.toThrow(
      "NEXT_REDIRECT:https://pay.jp.test/remainder"
    );
    expect(mockStartSeriesRemainderCheckout.mock.calls[0]?.[0]).toMatchObject({
      provider: "payjp",
    });
  });

  it.each([
    ["takes no payments", { acceptsPayments: false }],
    ["could not be read", null],
  ])(
    "returns the reader to the series page before asking them to sign in when the site %s",
    async (_, tenant) => {
      mockGetTenantSiteInfo.mockResolvedValueOnce(tenant);

      const { startSeriesRemainderCheckoutAction } = await import("./actions");

      await expect(
        startSeriesRemainderCheckoutAction(remainderForm())
      ).rejects.toThrow(new Error("NEXT_REDIRECT:/ja/series/SeriesAAAAA1"));
      expect(mockRequirePublicSession).not.toHaveBeenCalled();
      expect(mockStartSeriesRemainderCheckout).not.toHaveBeenCalled();
    }
  );

  it.each([
    ["every episode already held", Code.AlreadyExists],
    ["nothing left that one checkout can sell", Code.FailedPrecondition],
  ])(
    "returns the reader to the series page, which words %s itself",
    async (_, code) => {
      mockStartSeriesRemainderCheckout.mockRejectedValueOnce(
        new ConnectError("refused", code)
      );

      const { startSeriesRemainderCheckoutAction } = await import("./actions");

      await expect(
        startSeriesRemainderCheckoutAction(remainderForm())
      ).rejects.toThrow("NEXT_REDIRECT:/ja/series/SeriesAAAAA1");
    }
  );

  it("sends a reader whose session was rejected to sign in and come back to the series", async () => {
    mockStartSeriesRemainderCheckout.mockRejectedValueOnce(endedSessionError());
    await runRealSessionReauthOnce(mockWithPublicSessionReauth);

    const { startSeriesRemainderCheckoutAction } = await import("./actions");

    await expect(
      startSeriesRemainderCheckoutAction(remainderForm())
    ).rejects.toThrow(
      "NEXT_REDIRECT:/ja/login?returnTo=%2Fseries%2FSeriesAAAAA1&reason=session_revoked"
    );
  });

  it("reports a checkout of an episode the reader is credited on as one that could not start", async () => {
    mockStartSeriesRemainderCheckout.mockRejectedValueOnce(
      new ConnectError("credited", Code.PermissionDenied)
    );

    const { startSeriesRemainderCheckoutAction } = await import("./actions");

    await expect(
      startSeriesRemainderCheckoutAction(remainderForm())
    ).rejects.toThrow("NEXT_REDIRECT:/ja/series/SeriesAAAAA1?checkout=error");
  });
});

describe("applyVolumePromotionCodeAction", () => {
  const otherVolumeId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

  it("quotes nothing for a form that names no volume and returns to the series page", async () => {
    const { applyVolumePromotionCodeAction } = await import("./actions");

    await expect(
      applyVolumePromotionCodeAction(
        { kind: "none" },
        volumeCodeForm("SPRING10")
      )
    ).rejects.toThrow(new Error("NEXT_REDIRECT:/en/series/SeriesAAAAA1"));
    expect(mockRequirePublicSession).not.toHaveBeenCalled();
    expect(mockPreviewPromotionCode).not.toHaveBeenCalled();
  });

  it("quotes every volume in one call", async () => {
    mockPreviewPromotionCode.mockResolvedValueOnce({
      quotes: [
        quoted({ listPrice: 350, price: 280 }),
        quoted({ listPrice: 500, price: 400 }),
      ],
    });

    const { applyVolumePromotionCodeAction } = await import("./actions");

    await expect(
      applyVolumePromotionCodeAction(
        { kind: "none" },
        volumeCodeForm("spring10", volumeId, otherVolumeId)
      )
    ).resolves.toEqual({
      code: "spring10",
      kind: "applied",
      quotes: {
        [otherVolumeId]: { listPrice: 500, price: 400 },
        [volumeId]: { listPrice: 350, price: 280 },
      },
    });
    expect(mockPreviewPromotionCode).toHaveBeenCalledOnce();
    expect(mockPreviewPromotionCode.mock.calls[0]?.[0]).toEqual({
      code: "spring10",
      sales: [{ volumeId }, { volumeId: otherVolumeId }],
      client: StartEpisodeCheckoutRequest_Client.WEB,
      surface: ClientSurface.WEB,
      tenant: { tenantId },
    });
  });

  it("leaves a volume the code does not apply to at its price", async () => {
    mockPreviewPromotionCode.mockResolvedValueOnce({
      quotes: [
        quoted({ listPrice: 350, price: 280 }),
        quoted({
          listPrice: 500,
          price: 500,
          refusal: PromotionCodeQuote_Refusal.NOT_APPLICABLE,
        }),
      ],
    });

    const { applyVolumePromotionCodeAction } = await import("./actions");

    await expect(
      applyVolumePromotionCodeAction(
        { kind: "none" },
        volumeCodeForm("SPRING10", volumeId, otherVolumeId)
      )
    ).resolves.toEqual({
      code: "SPRING10",
      kind: "applied",
      quotes: { [volumeId]: { listPrice: 350, price: 280 } },
    });
  });

  it("says the code applies to none of the volumes", async () => {
    mockPreviewPromotionCode.mockResolvedValueOnce({
      quotes: [
        quoted({
          listPrice: 350,
          price: 350,
          refusal: PromotionCodeQuote_Refusal.NOT_APPLICABLE,
        }),
      ],
    });

    const { applyVolumePromotionCodeAction } = await import("./actions");

    await expect(
      applyVolumePromotionCodeAction(
        { kind: "none" },
        volumeCodeForm("SPRING10", volumeId)
      )
    ).resolves.toEqual({
      code: "SPRING10",
      kind: "refused",
      reason: "not_applicable",
    });
  });

  it("words a refusal of the code itself", async () => {
    mockPreviewPromotionCode.mockRejectedValueOnce(
      promotionCodeRefusal("PROMOTION_CODE_EXPIRED")
    );

    const { applyVolumePromotionCodeAction } = await import("./actions");

    await expect(
      applyVolumePromotionCodeAction(
        { kind: "none" },
        volumeCodeForm("SPRING10", volumeId)
      )
    ).resolves.toEqual({
      code: "SPRING10",
      kind: "refused",
      reason: "expired",
    });
  });

  it("sends a reader whose session ended to sign in", async () => {
    mockPreviewPromotionCode.mockRejectedValueOnce(endedSessionError());
    await runRealSessionReauthOnce(mockWithPublicSessionReauth);

    const { applyVolumePromotionCodeAction } = await import("./actions");

    await expect(
      applyVolumePromotionCodeAction(
        { kind: "none" },
        volumeCodeForm("SPRING10", volumeId)
      )
    ).rejects.toThrow(
      "NEXT_REDIRECT:/login?returnTo=%2Fseries%2FSeriesAAAAA1&reason=session_revoked"
    );
  });
});

describe("a request from another origin", () => {
  beforeEach(() => {
    mockStartVolumeCheckout.mockResolvedValue({
      checkoutUrl: "https://checkout.stripe.test/volume",
    });
    mockStartSeriesRemainderCheckout.mockResolvedValue({
      checkoutUrl: "https://checkout.stripe.test/remainder",
    });
    mockPreviewPromotionCode.mockResolvedValue({
      quotes: [quoted({ listPrice: 350, price: 280 })],
    });
  });

  it.each([
    [
      "startVolumeCheckoutAction",
      async () => {
        const form = volumeForm();
        form.set("promotionCode", "SPRING10");
        const { startVolumeCheckoutAction } = await import("./actions");

        return startVolumeCheckoutAction(form);
      },
    ],
    [
      "applyVolumePromotionCodeAction",
      async () => {
        const { applyVolumePromotionCodeAction } = await import("./actions");

        return applyVolumePromotionCodeAction(
          { kind: "none" },
          volumeCodeForm("SPRING10", volumeId)
        );
      },
    ],
    [
      "startSeriesRemainderCheckoutAction",
      async () => {
        const { startSeriesRemainderCheckoutAction } =
          await import("./actions");

        return startSeriesRemainderCheckoutAction(remainderForm());
      },
    ],
  ])("%s is refused before anything is sent", async (_name, run) => {
    mockAssertSameOrigin.mockRejectedValueOnce(
      new Error("cross-origin request")
    );

    await expect(run()).rejects.toThrow("cross-origin request");
    expect(mockRequirePublicSession).not.toHaveBeenCalled();
    expect(mockStartVolumeCheckout).not.toHaveBeenCalled();
    expect(mockStartSeriesRemainderCheckout).not.toHaveBeenCalled();
    expect(mockPreviewPromotionCode).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});
