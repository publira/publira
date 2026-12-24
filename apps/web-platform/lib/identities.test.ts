import {
  BadRequestSchema,
  Code,
  ConnectError,
  ErrorInfoSchema,
  RPC_ERROR_REASON,
} from "@publira/api-client/errors";
import { IdentityProvider } from "@publira/api-client/platform/auth";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getMyIdentities, identityChangeRefusal } from "./identities";

const { mockCacheTag, mockListMyIdentities, mockResolveAccessToken } =
  vi.hoisted(() => ({
    mockCacheTag: vi.fn(),
    mockListMyIdentities: vi.fn(),
    mockResolveAccessToken: vi.fn(),
  }));

vi.mock("next/cache", () => ({ cacheLife: vi.fn(), cacheTag: mockCacheTag }));

vi.mock("./api-client", () => ({
  SHARED_READ_CACHE_LIFE: {},
  apiClient: { auth: { listMyIdentities: mockListMyIdentities } },
  buildClientAddressHeaders: vi.fn(),
  buildSessionHeaders: (accessToken: string) => ({
    headers: { Authorization: `Bearer ${accessToken}` },
  }),
}));

vi.mock("./session", () => ({ resolveAccessToken: mockResolveAccessToken }));

vi.mock("./session-cookie", () => ({ toPlatformSession: vi.fn() }));

const withReason = (code: Code, reason: string) =>
  new ConnectError("refused", code, undefined, [
    { desc: ErrorInfoSchema, value: { reason, domain: "publira" } },
  ]);

const withViolation = (field: string) =>
  new ConnectError("refused", Code.InvalidArgument, undefined, [
    { desc: BadRequestSchema, value: { fieldViolations: [{ field }] } },
  ]);

beforeEach(() => {
  vi.clearAllMocks();
  mockResolveAccessToken.mockResolvedValue("session-token");
});

describe("getMyIdentities", () => {
  it("reads the operator's own linked accounts and whether they have a password", async () => {
    mockListMyIdentities.mockResolvedValueOnce({
      hasPassword: false,
      identities: [
        {
          email: "op@example.com",
          linkedAt: "2026-12-01T00:00:00Z",
          provider: IdentityProvider.MICROSOFT,
        },
        {
          email: "op@example.com",
          linkedAt: "2026-12-01T00:00:00Z",
          provider: IdentityProvider.UNSPECIFIED,
        },
      ],
    });

    await expect(getMyIdentities()).resolves.toEqual({
      hasPassword: false,
      identities: [
        {
          email: "op@example.com",
          linkedAt: "2026-12-01T00:00:00Z",
          provider: "microsoft",
        },
      ],
      ok: true,
    });
    expect(mockListMyIdentities).toHaveBeenCalledWith(
      {},
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(mockCacheTag).toHaveBeenCalledWith("platform-identities");
  });

  it("takes an operator of a server without linked accounts to have a password", async () => {
    mockListMyIdentities.mockRejectedValueOnce(
      new ConnectError("unknown method", Code.Unimplemented)
    );

    await expect(getMyIdentities()).resolves.toEqual({
      hasPassword: true,
      identities: [],
      ok: true,
    });
  });

  it("asks for a sign-in when the session was refused", async () => {
    mockListMyIdentities.mockRejectedValueOnce(
      new ConnectError("invalid token", Code.Unauthenticated)
    );

    await expect(getMyIdentities()).resolves.toEqual({
      ok: false,
      requiresSignIn: true,
    });
  });
});

describe("identityChangeRefusal", () => {
  it.each([
    [
      "already_linked",
      withReason(
        Code.FailedPrecondition,
        RPC_ERROR_REASON.providerAlreadyLinked
      ),
      "link",
    ],
    [
      "linked_elsewhere",
      withReason(
        Code.FailedPrecondition,
        RPC_ERROR_REASON.identityLinkedToAnotherAccount
      ),
      "link",
    ],
    ["unconfirmed", withViolation("confirmation.provider"), "link"],
    ["unverified", withViolation("identity.nonce"), "link"],
    [
      "unavailable",
      new ConnectError("no client", Code.FailedPrecondition),
      "link",
    ],
    [
      "last_method",
      new ConnectError("last one", Code.FailedPrecondition),
      "unlink",
    ],
    ["failed", new ConnectError("raced", Code.Aborted), "link"],
  ] as const)("names a refusal %s", (refusal, error, change) => {
    expect(identityChangeRefusal(error, change)).toBe(refusal);
  });

  it("lets a session that is gone through to the sign-in screen", () => {
    const error = new ConnectError("invalid token", Code.Unauthenticated);

    expect(() => identityChangeRefusal(error, "link")).toThrow(error);
  });
});
