import { beforeEach, describe, expect, it, vi } from "vitest";

import { expectSignInRedirect } from "#lib/auth-session.testing";

const { mockListAuditActorCandidates } = vi.hoisted(() => ({
  mockListAuditActorCandidates: vi.fn(),
}));

vi.mock("next/headers", async () => {
  const { requestWithoutSession } = await import("#lib/auth-session.testing");

  return requestWithoutSession;
});

vi.mock("#lib/audit", () => ({
  listAuditActorCandidates: mockListAuditActorCandidates,
}));

const { searchAuditActorsAction } = await import("./actor-candidates-action");

const TENANT_ID = "11111111-1111-4111-8111-111111111111";

describe("searchAuditActorsAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("offers the members the trimmed query found", async () => {
    const actors = [{ id: "USER001", name: "Mina Sato" }];
    mockListAuditActorCandidates.mockResolvedValueOnce({ actors, ok: true });

    await expect(
      searchAuditActorsAction(TENANT_ID, "  mina ", "en")
    ).resolves.toEqual({ actors, ok: true });
    expect(mockListAuditActorCandidates).toHaveBeenCalledWith(TENANT_ID, "en", {
      limit: 20,
      query: "mina",
    });
  });

  it("sends a search without a session to sign-in", async () => {
    mockListAuditActorCandidates.mockResolvedValueOnce({
      actors: [],
      message: "Your session is no longer valid. Please sign in again.",
      ok: false,
      requiresSignIn: true,
    });

    await expectSignInRedirect(
      searchAuditActorsAction(TENANT_ID, "mina", "en")
    );
  });
});
