import { IdentityProvider } from "@publira/api-client/admin/auth";
import {
  BadRequestSchema,
  Code,
  ConnectError,
  ErrorInfoSchema,
  RPC_ERROR_REASON,
} from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  confirmingProviders,
  getMyIdentities,
  linkRefusal,
} from "./identities";

const { mockCacheTag, mockListMyIdentities, mockGetAccessToken } = vi.hoisted(
  () => ({
    mockCacheTag: vi.fn(),
    mockListMyIdentities: vi.fn(),
    mockGetAccessToken: vi.fn(),
  })
);

vi.mock("next/cache", () => ({ cacheLife: vi.fn(), cacheTag: mockCacheTag }));

vi.mock("./api-client", () => ({
  apiClient: { auth: { listMyIdentities: mockListMyIdentities } },
  withClientAddressHeaders: vi.fn(),
  withSessionHeaders: (accessToken: string) => ({
    headers: { Authorization: `Bearer ${accessToken}` },
  }),
}));

vi.mock("./session", () => ({ getAccessToken: mockGetAccessToken }));

vi.mock("./session-cookie", () => ({ toAdminSession: vi.fn() }));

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
  mockGetAccessToken.mockResolvedValue("session-token");
});

describe("getMyIdentities", () => {
  it("reads the operator's own linked accounts, those linked on the site alone among them", async () => {
    mockListMyIdentities.mockResolvedValueOnce({
      hasPassword: false,
      identities: [
        {
          consoleLinkedAt: "",
          email: "op@example.com",
          provider: IdentityProvider.MICROSOFT,
        },
        {
          consoleLinkedAt: "2026-12-01T00:00:00Z",
          email: "op@example.com",
          provider: IdentityProvider.UNSPECIFIED,
        },
      ],
    });

    await expect(getMyIdentities("TENANT001")).resolves.toEqual({
      hasPassword: false,
      identities: [
        {
          consoleLinkedAt: "",
          email: "op@example.com",
          provider: "microsoft",
        },
      ],
      ok: true,
    });
    expect(mockListMyIdentities).toHaveBeenCalledWith(
      { tenant: { tenantId: "TENANT001" } },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT001:admin-identities"
    );
  });

  it("takes an operator of a server without linked accounts to have a password", async () => {
    mockListMyIdentities.mockRejectedValueOnce(
      new ConnectError("unknown method", Code.Unimplemented)
    );

    await expect(getMyIdentities("TENANT001")).resolves.toEqual({
      hasPassword: true,
      identities: [],
      ok: true,
    });
  });

  it("asks for a sign-in when the session was refused", async () => {
    mockListMyIdentities.mockRejectedValueOnce(
      new ConnectError("invalid token", Code.Unauthenticated)
    );

    await expect(getMyIdentities("TENANT001")).resolves.toEqual({
      ok: false,
      requiresSignIn: true,
    });
  });
});

describe("linkRefusal", () => {
  it.each([
    [
      "already_linked",
      withReason(
        Code.FailedPrecondition,
        RPC_ERROR_REASON.providerAlreadyLinked
      ),
    ],
    [
      "linked_elsewhere",
      withReason(
        Code.FailedPrecondition,
        RPC_ERROR_REASON.identityLinkedToAnotherAccount
      ),
    ],
    ["unconfirmed", withViolation("linked_identity.provider")],
    ["unverified", withViolation("identity.nonce")],
    ["unavailable", new ConnectError("no client", Code.FailedPrecondition)],
    ["failed", new ConnectError("raced", Code.Aborted)],
  ] as const)("names a refusal %s", (refusal, error) => {
    expect(linkRefusal(error)).toBe(refusal);
  });

  it("lets a session that is gone through to the sign-in screen", () => {
    const error = new ConnectError("invalid token", Code.Unauthenticated);

    expect(() => linkRefusal(error)).toThrow(error);
  });
});

describe("confirmingProviders", () => {
  it("takes only an account that signs in to the console, at a provider it still has a client for", () => {
    const linked = "2026-12-01T00:00:00Z";

    const google = {
      consoleLinkedAt: linked,
      email: "",
      provider: "google",
    } as const;

    const microsoft = { ...google, provider: "microsoft" } as const;

    const clients = [
      { provider: "google" },
      { provider: "microsoft" },
    ] as const;

    expect(confirmingProviders([google, microsoft], [clients[0]])).toEqual([
      "google",
    ]);

    expect(
      confirmingProviders([{ ...microsoft, consoleLinkedAt: "" }], clients)
    ).toEqual([]);
  });
});
