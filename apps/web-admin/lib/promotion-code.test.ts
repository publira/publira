import {
  PromotionCodeDiscountKind,
  PromotionCodeTargetKind,
} from "@publira/api-client/admin/promotion-code";
import { PurchaseKind } from "@publira/api-client/admin/types";
import type { PromotionCode } from "@publira/api-client/admin/types";
import {
  BadRequestSchema,
  Code,
  ConnectError,
} from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";

import type * as PromotionCodeModule from "./promotion-code";

const {
  mockCacheLife,
  mockCacheTag,
  mockCreatePromotionCode,
  mockDeletePromotionCode,
  mockGetAccessToken,
  mockGetPromotionCode,
  mockListPromotionCodeRedemptions,
  mockListPromotionCodes,
  mockPausePromotionCode,
  mockResumePromotionCode,
  mockUpdatePromotionCode,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockCreatePromotionCode: vi.fn(),
  mockDeletePromotionCode: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockGetPromotionCode: vi.fn(),
  mockListPromotionCodeRedemptions: vi.fn(),
  mockListPromotionCodes: vi.fn(),
  mockPausePromotionCode: vi.fn(),
  mockResumePromotionCode: vi.fn(),
  mockUpdatePromotionCode: vi.fn(),
}));

vi.mock("./session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("./api-client", () => ({
  apiClient: {
    promotionCodes: {
      createPromotionCode: mockCreatePromotionCode,
      deletePromotionCode: mockDeletePromotionCode,
      getPromotionCode: mockGetPromotionCode,
      listPromotionCodeRedemptions: mockListPromotionCodeRedemptions,
      listPromotionCodes: mockListPromotionCodes,
      pausePromotionCode: mockPausePromotionCode,
      resumePromotionCode: mockResumePromotionCode,
      updatePromotionCode: mockUpdatePromotionCode,
    },
  },
  withSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

const CODE_ID = "018f0e6a-7000-7000-8000-000000000001";
const SERIES_ID = "018f0e6a-7000-7000-8000-000000000201";

const promotionCode = (
  overrides: Partial<Omit<PromotionCode, "$typeName" | "$unknown">> = {}
) => ({
  code: "Welcome10",
  createdAt: "2026-02-01T00:00:00Z",
  currency: "JPY",
  discountKind: PromotionCodeDiscountKind.PERCENT,
  discountValue: 10,
  id: CODE_ID,
  limits: {
    endsAt: "",
    maxRedemptions: 0,
    maxRedemptionsPerReader: 1,
    startsAt: "",
  },
  pausedAt: "",
  redemptionCount: 3,
  targetId: "",
  targetKind: PromotionCodeTargetKind.CATALOG,
  targetTitle: "",
  ...overrides,
});

const createInput = {
  code: "WELCOME10",
  currency: "JPY",
  discountKind: "amount",
  discountValue: 100,
  limits: {
    endsAt: "",
    maxRedemptions: 0,
    maxRedemptionsPerReader: 0,
    startsAt: "",
  },
  targetId: SERIES_ID,
  targetKind: "series",
  tenantId: "TENANT001",
} as const;

beforeEach(() => {
  vi.resetModules();
  mockGetAccessToken.mockResolvedValue("session-token");
});

describe("listPromotionCodes", () => {
  it("carries the codes' tag, is refetched once a minute old, and maps each code", async () => {
    mockListPromotionCodes.mockResolvedValue({
      nextToken: "next-page",
      previousToken: "",
      promotionCodes: [
        promotionCode(),
        promotionCode({
          discountKind: PromotionCodeDiscountKind.AMOUNT,
          discountValue: 100,
          targetId: SERIES_ID,
          targetKind: PromotionCodeTargetKind.SERIES,
          targetTitle: "Series 1",
        }),
      ],
    });

    const { listPromotionCodes } = await import("./promotion-code");

    const result = await listPromotionCodes("TENANT001", "en", {
      token: "this-page",
    });

    expect(mockListPromotionCodes).toHaveBeenCalledWith(
      { limit: 20, tenant: { tenantId: "TENANT001" }, token: "this-page" },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT001:promotion-codes"
    );
    expect(mockCacheLife).toHaveBeenCalledWith({ stale: 60 });
    expect(result).toMatchObject({
      codes: [
        {
          discount: { kind: "percent", percent: 10 },
          maxRedemptionsPerReader: 1,
          redemptionCount: 3,
          target: { kind: "catalog" },
        },
        {
          discount: { amount: 100, currency: "JPY", kind: "amount" },
          target: { id: SERIES_ID, kind: "series", title: "Series 1" },
        },
      ],
      nextToken: "next-page",
      ok: true,
    });
  });

  it("reports a failure the API classifies as a message instead of throwing", async () => {
    mockListPromotionCodes.mockRejectedValue(
      new ConnectError("down", Code.Unavailable)
    );

    const { listPromotionCodes } = await import("./promotion-code");
    const result = await listPromotionCodes("TENANT001", "en");

    expect(result.ok).toBe(false);
    expect(result.codes).toEqual([]);
    expect(result.message).toBeTruthy();
  });

  it("asks for a sign-in when there is no session, without calling the API", async () => {
    mockGetAccessToken.mockResolvedValue("");

    const { listPromotionCodes } = await import("./promotion-code");
    const result = await listPromotionCodes("TENANT001", "en");

    expect(result).toMatchObject({ ok: false, requiresSignIn: true });
    expect(mockListPromotionCodes).not.toHaveBeenCalled();
  });

  it("throws an error it cannot classify only outside the cache scope", async () => {
    mockListPromotionCodes.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    const { listPromotionCodes } = await import("./promotion-code");

    await expect(listPromotionCodes("TENANT001", "en")).rejects.toThrow(Error);
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });
});

describe("getPromotionCode", () => {
  it("answers a code the tenant does not hold, or deleted, as none", async () => {
    mockGetPromotionCode.mockRejectedValue(
      new ConnectError("promotion code not found", Code.NotFound)
    );

    const { getPromotionCode } = await import("./promotion-code");

    await expect(getPromotionCode("TENANT001", CODE_ID, "en")).resolves.toEqual(
      { code: null, ok: true }
    );
    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT001:promotion-codes"
    );
  });

  it("throws an error it cannot classify only outside the cache scope", async () => {
    mockGetPromotionCode.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    const { getPromotionCode } = await import("./promotion-code");

    await expect(getPromotionCode("TENANT001", CODE_ID, "en")).rejects.toThrow(
      Error
    );
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });
});

describe("listPromotionCodeRedemptions", () => {
  it("carries the codes' tag and maps each purchase the code discounted", async () => {
    mockListPromotionCodeRedemptions.mockResolvedValue({
      nextToken: "",
      previousToken: "",
      redemptions: [
        {
          currency: "JPY",
          id: "REDEMPTION001",
          kind: PurchaseKind.RENTAL,
          listPrice: 300,
          listPriceAmount: 300n,
          price: 270,
          priceAmount: 270n,
          purchaseId: "PURCHASE001",
          readerEmail: "reader@example.com",
          readerPublicId: "READER001",
          redeemedAt: "2026-03-02T12:00:00Z",
          title: "Episode 1",
        },
      ],
    });

    const { listPromotionCodeRedemptions } = await import("./promotion-code");

    const result = await listPromotionCodeRedemptions(
      "TENANT001",
      CODE_ID,
      "en"
    );

    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT001:promotion-codes"
    );
    expect(mockCacheLife).toHaveBeenCalledWith({ stale: 60 });
    expect(result.redemptions).toEqual([
      {
        currency: "JPY",
        id: "REDEMPTION001",
        listPrice: 300n,
        price: 270n,
        purchaseId: "PURCHASE001",
        readerEmail: "reader@example.com",
        readerPublicId: "READER001",
        redeemedAt: "2026-03-02T12:00:00Z",
        rental: true,
        title: "Episode 1",
      },
    ]);
  });

  it("reads the int32 prices of a server that sends no int64 ones", async () => {
    mockListPromotionCodeRedemptions.mockResolvedValue({
      nextToken: "",
      previousToken: "",
      redemptions: [
        {
          listPrice: 300,
          listPriceAmount: 0n,
          price: 270,
          priceAmount: 0n,
        },
      ],
    });

    const { listPromotionCodeRedemptions } = await import("./promotion-code");

    const result = await listPromotionCodeRedemptions(
      "TENANT001",
      CODE_ID,
      "en"
    );

    expect(result.redemptions[0]).toMatchObject({
      listPrice: 300n,
      price: 270n,
    });
  });

  it("throws an error it cannot classify only outside the cache scope", async () => {
    mockListPromotionCodeRedemptions.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    const { listPromotionCodeRedemptions } = await import("./promotion-code");

    await expect(
      listPromotionCodeRedemptions("TENANT001", CODE_ID, "en")
    ).rejects.toThrow(Error);
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });
});

describe("createPromotionCode", () => {
  it("sends the code with its discount, target, and limits", async () => {
    mockCreatePromotionCode.mockResolvedValue({
      promotionCode: promotionCode(),
    });

    const { createPromotionCode } = await import("./promotion-code");
    const result = await createPromotionCode(createInput, "en");

    expect(mockCreatePromotionCode).toHaveBeenCalledWith(
      {
        code: "WELCOME10",
        currency: "JPY",
        discountKind: PromotionCodeDiscountKind.AMOUNT,
        discountValue: 100,
        limits: createInput.limits,
        targetId: SERIES_ID,
        targetKind: PromotionCodeTargetKind.SERIES,
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result.ok).toBe(true);
  });

  it("words a code already in use on the code's field", async () => {
    mockCreatePromotionCode.mockRejectedValue(
      new ConnectError(
        "a promotion code is already spelled so",
        Code.AlreadyExists
      )
    );

    const { createPromotionCode } = await import("./promotion-code");
    const result = await createPromotionCode(createInput, "en");

    expect(result).toMatchObject({
      fieldErrors: {
        code: "Another promotion code is already spelled this way. Choose another code.",
      },
      ok: false,
    });
  });

  it.each([
    [
      "discount_value",
      "discount_value",
      "The discount is out of range. Enter a percentage from 1 to 100, or an amount above zero.",
    ],
    [
      "target_id",
      "target_id",
      "Choose what the code applies to. A label, series, volume, or episode that has been removed cannot be chosen.",
    ],
    ["limits.ends_at", "ends_at", "The end has to be after the start."],
  ])(
    "words a refusal of %s on the %s field",
    async (violation, field, message) => {
      mockCreatePromotionCode.mockRejectedValue(
        new ConnectError("refused", Code.InvalidArgument, undefined, [
          {
            desc: BadRequestSchema,
            value: { fieldViolations: [{ field: violation }] },
          },
        ])
      );

      const { createPromotionCode } = await import("./promotion-code");
      const result = await createPromotionCode(createInput, "en");

      expect(result).toEqual({
        fieldErrors: { [field]: message },
        message: "Please check the information you entered.",
        ok: false,
      });
    }
  );
});

describe("setPromotionCodePaused", () => {
  it.each([
    [true, mockPausePromotionCode],
    [false, mockResumePromotionCode],
  ])("pauses or resumes the code (paused: %s)", async (paused, rpc) => {
    rpc.mockResolvedValue({ promotionCode: promotionCode() });

    const { setPromotionCodePaused } = await import("./promotion-code");

    const result = await setPromotionCodePaused(
      { paused, id: CODE_ID, tenantId: "TENANT001" },
      "en"
    );

    expect(rpc).toHaveBeenCalledWith(
      { promotionCodeId: CODE_ID, tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result.ok).toBe(true);
  });
});

describe("updatePromotionCode", () => {
  const limits = {
    endsAt: "2099-03-01T00:00:00Z",
    maxRedemptions: 100,
    maxRedemptionsPerReader: 2,
    startsAt: "2099-02-01T00:00:00Z",
  };

  it("sends the window and the limits, and answers the stored code", async () => {
    mockUpdatePromotionCode.mockResolvedValueOnce({
      promotionCode: { ...promotionCode(), limits },
    });

    const { updatePromotionCode } = await import("./promotion-code");

    const result = await updatePromotionCode(
      { limits, id: CODE_ID, tenantId: "TENANT001" },
      "en"
    );

    expect(mockUpdatePromotionCode).toHaveBeenCalledWith(
      { limits, promotionCodeId: CODE_ID, tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toMatchObject({
      code: { ...limits, id: CODE_ID },
      ok: true,
    });
  });

  it("words a window that ends before it starts on the end's field", async () => {
    mockUpdatePromotionCode.mockRejectedValueOnce(
      new ConnectError("refused", Code.InvalidArgument, undefined, [
        {
          desc: BadRequestSchema,
          value: { fieldViolations: [{ field: "limits.ends_at" }] },
        },
      ])
    );

    const { updatePromotionCode } = await import("./promotion-code");

    await expect(
      updatePromotionCode({ limits, id: CODE_ID, tenantId: "TENANT001" }, "en")
    ).resolves.toEqual({
      fieldErrors: { ends_at: "The end has to be after the start." },
      message: "Please check the information you entered.",
      ok: false,
    });
  });
});

describe("deletePromotionCode", () => {
  it("names the code it deletes", async () => {
    mockDeletePromotionCode.mockResolvedValueOnce({});

    const { deletePromotionCode } = await import("./promotion-code");

    await expect(
      deletePromotionCode({ id: CODE_ID, tenantId: "TENANT001" }, "en")
    ).resolves.toEqual({ ok: true });
    expect(mockDeletePromotionCode).toHaveBeenCalledWith(
      { promotionCodeId: CODE_ID, tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
  });
});

describe("every write", () => {
  interface Write {
    /** The answer to a response without the code; absent where none is read. */
    missing?: string;
    name: string;
    /** The wording of a refused precondition that names no field. */
    refused: string;
    rpc: Mock;
    write: (lib: typeof PromotionCodeModule) => Promise<{ ok: boolean }>;
  }

  const SAVE_FAILED =
    "Could not save the promotion code. Please try again later.";

  const CHANGE_FAILED =
    "Could not change the promotion code. Please try again later.";

  const writes: Write[] = [
    {
      missing: SAVE_FAILED,
      name: "createPromotionCode",
      refused: SAVE_FAILED,
      rpc: mockCreatePromotionCode,
      write: (lib) => lib.createPromotionCode(createInput, "en"),
    },
    {
      name: "deletePromotionCode",
      refused: "Could not delete the promotion code. Please try again later.",
      rpc: mockDeletePromotionCode,
      write: (lib) =>
        lib.deletePromotionCode({ id: CODE_ID, tenantId: "TENANT001" }, "en"),
    },
    {
      missing: CHANGE_FAILED,
      name: "setPromotionCodePaused",
      refused: CHANGE_FAILED,
      rpc: mockPausePromotionCode,
      write: (lib) =>
        lib.setPromotionCodePaused(
          { id: CODE_ID, paused: true, tenantId: "TENANT001" },
          "en"
        ),
    },
    {
      missing: SAVE_FAILED,
      name: "updatePromotionCode",
      refused: SAVE_FAILED,
      rpc: mockUpdatePromotionCode,
      write: (lib) =>
        lib.updatePromotionCode(
          { id: CODE_ID, limits: createInput.limits, tenantId: "TENANT001" },
          "en"
        ),
    },
  ];

  it.each(writes)(
    "$name answers a missing session without calling the API",
    async ({ rpc, write }) => {
      mockGetAccessToken.mockResolvedValue("");

      await expect(write(await import("./promotion-code"))).resolves.toEqual({
        message: "Your session is no longer valid. Please sign in again.",
        ok: false,
      });
      expect(rpc).not.toHaveBeenCalled();
    }
  );

  it.each(writes)(
    "$name rethrows a session the API rejects",
    async ({ rpc, write }) => {
      const error = new ConnectError("session expired", Code.Unauthenticated);
      rpc.mockRejectedValueOnce(error);

      await expect(write(await import("./promotion-code"))).rejects.toBe(error);
    }
  );

  it.each(writes)(
    "$name rethrows an error it cannot classify",
    async ({ rpc, write }) => {
      const error = new ConnectError("boom", Code.Internal);
      rpc.mockRejectedValueOnce(error);

      await expect(write(await import("./promotion-code"))).rejects.toBe(error);
    }
  );

  it.each(writes)("$name says the code is gone", async ({ rpc, write }) => {
    rpc.mockRejectedValueOnce(new ConnectError("not found", Code.NotFound));

    await expect(write(await import("./promotion-code"))).resolves.toEqual({
      message: "This promotion code was not found. It may have been deleted.",
      ok: false,
    });
  });

  it.each(writes)(
    "$name words a refused precondition that names no field",
    async ({ refused, rpc, write }) => {
      rpc.mockRejectedValueOnce(
        new ConnectError("refused", Code.FailedPrecondition)
      );

      await expect(write(await import("./promotion-code"))).resolves.toEqual({
        message: refused,
        ok: false,
      });
    }
  );

  it.each(writes.filter(({ missing }) => missing !== undefined))(
    "$name reports the failure when the API answers no code",
    async ({ missing, rpc, write }) => {
      rpc.mockResolvedValueOnce({});

      await expect(write(await import("./promotion-code"))).resolves.toEqual({
        message: missing,
        ok: false,
      });
    }
  );
});
