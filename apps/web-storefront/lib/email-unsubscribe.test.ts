import { Code, ConnectError } from "@publira/api-client/errors";
import { NotificationEmailCategory } from "@publira/api-client/public/notification";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  unsubscribeNotificationEmail,
  unsubscribeTokenFormSchema,
  unsubscribeTokenSearchParamSchema,
} from "./email-unsubscribe";

const { mockUnsubscribe } = vi.hoisted(() => ({
  mockUnsubscribe: vi.fn(),
}));

const CLIENT_ADDRESS_HEADERS = {
  headers: new Headers({ "x-forwarded-for": "198.51.100.7" }),
};

vi.mock("./api-client", () => ({
  apiClient: {
    notification: { unsubscribeNotificationEmail: mockUnsubscribe },
  },
  buildClientAddressHeaders: () => Promise.resolve(CLIENT_ADDRESS_HEADERS),
}));

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const token = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJyZWFkZXIifQ.c2lnbmF0dXJl";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("unsubscribeTokenSearchParamSchema", () => {
  it("keeps a token the server could have written into a mail", () => {
    expect(unsubscribeTokenSearchParamSchema.parse(token)).toBe(token);
  });

  it.each([
    ["a missing one", undefined],
    ["one with characters a URL would have escaped", "abc def"],
    ["one past the bound", "a".repeat(2049)],
  ])("answers no token for %s", (_label, value) => {
    expect(unsubscribeTokenSearchParamSchema.parse(value)).toBe("");
  });
});

describe("unsubscribeTokenFormSchema", () => {
  it("refuses a field that is not a token", () => {
    expect(unsubscribeTokenFormSchema.safeParse(token).success).toBe(true);
    expect(unsubscribeTokenFormSchema.safeParse("a/b").success).toBe(false);
    expect(unsubscribeTokenFormSchema.safeParse(null).success).toBe(false);
  });
});

describe("unsubscribeNotificationEmail", () => {
  it("hands the token to the tenant with the reader's address", async () => {
    mockUnsubscribe.mockResolvedValue({
      category: NotificationEmailCategory.FOLLOWED_CREATORS,
    });

    await expect(
      unsubscribeNotificationEmail(tenantId, token)
    ).resolves.toEqual({ category: "followed_creators", ok: true });
    expect(mockUnsubscribe).toHaveBeenCalledWith(
      { tenant: { tenantId }, token },
      CLIENT_ADDRESS_HEADERS
    );
  });

  it("answers a category this build has no name for as none", async () => {
    mockUnsubscribe.mockResolvedValue({
      category: NotificationEmailCategory.UNSPECIFIED,
    });

    await expect(
      unsubscribeNotificationEmail(tenantId, token)
    ).resolves.toEqual({ category: null, ok: true });
  });

  it.each([
    [Code.Unauthenticated, "invalid_link"],
    [Code.InvalidArgument, "invalid_link"],
    [Code.NotFound, "account_gone"],
  ])("answers %s as %s", async (code, reason) => {
    mockUnsubscribe.mockRejectedValue(new ConnectError("refused", code));

    await expect(
      unsubscribeNotificationEmail(tenantId, token)
    ).resolves.toEqual({ ok: false, reason });
  });

  it.each([
    [Code.ResourceExhausted, "rate_limited"],
    [Code.Unavailable, "unavailable"],
  ])("keeps the error of %s beside %s", async (code, reason) => {
    const error = new ConnectError("try later", code);
    mockUnsubscribe.mockRejectedValue(error);

    await expect(
      unsubscribeNotificationEmail(tenantId, token)
    ).resolves.toEqual({ cause: error, ok: false, reason });
  });

  it("throws a failure no RPC code accounts for", async () => {
    const error = new ConnectError("boom", Code.Internal);
    mockUnsubscribe.mockRejectedValue(error);

    await expect(unsubscribeNotificationEmail(tenantId, token)).rejects.toBe(
      error
    );
  });
});
