import {
  Code,
  ConnectError,
  ErrorInfoSchema,
} from "@publira/api-client/errors";
import { ClientSurface } from "@publira/api-client/public/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { getMyWaitFreeTicketState } from "./wait-free";

const { mockCacheLife, mockCacheTag, mockGetMyTicketState } = vi.hoisted(
  () => ({
    mockCacheLife: vi.fn(),
    mockCacheTag: vi.fn(),
    mockGetMyTicketState: vi.fn(),
  })
);

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

vi.mock("./api-client", () => ({
  apiClient: { waitFree: { getMyTicketState: mockGetMyTicketState } },
  buildSessionHeaders: (accessToken: string) => ({
    headers: { Authorization: `Bearer ${accessToken}` },
  }),
}));

const DROPPED_ENTRY = { expire: 0, revalidate: 0, stale: 0 };

const notOffered = () =>
  new ConnectError("off", Code.FailedPrecondition, undefined, [
    {
      desc: ErrorInfoSchema,
      value: { domain: "publira", reason: "WAIT_FREE_NOT_OFFERED" },
    },
  ]);

describe("getMyWaitFreeTicketState", () => {
  beforeEach(() => {
    mockCacheLife.mockReset();
    mockCacheTag.mockReset();
    mockGetMyTicketState.mockReset();
  });

  it("asks nothing for a guest", async () => {
    await expect(
      getMyWaitFreeTicketState("TENANT_001", "SERIES_ID", "", "en")
    ).resolves.toEqual({ ok: true, value: null });
    expect(mockGetMyTicketState).not.toHaveBeenCalled();
  });

  it("reads a ready ticket with the reader's session", async () => {
    mockGetMyTicketState.mockResolvedValueOnce({
      nextAvailableAt: "",
      openTickets: [],
    });

    await expect(
      getMyWaitFreeTicketState("TENANT_001", "SERIES_ID", "session", "en")
    ).resolves.toEqual({
      ok: true,
      value: { openUntil: new Map(), ready: true },
    });
    expect(mockGetMyTicketState).toHaveBeenCalledWith(
      {
        seriesId: "SERIES_ID",
        surface: ClientSurface.WEB,
        tenant: { tenantId: "TENANT_001" },
      },
      { headers: { Authorization: "Bearer session" } }
    );
    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT_001:reader-access"
    );
    expect(mockCacheLife).toHaveBeenCalledExactlyOnceWith({ stale: 30 });
  });

  it("fails when its lifetime cannot be declared", async () => {
    mockCacheLife.mockImplementationOnce(() => {
      throw new Error("no cache scope");
    });

    await expect(
      getMyWaitFreeTicketState("TENANT_001", "SERIES_ID", "session", "en")
    ).rejects.toThrow("no cache scope");
  });

  it("reads when a recharging ticket is ready and how long the used one keeps its episode open", async () => {
    mockGetMyTicketState.mockResolvedValueOnce({
      nextAvailableAt: "2026-10-06T03:00:00Z",
      openTickets: [
        { episodeId: "EPISODE_ID", expiresAt: "2026-10-08T04:00:00Z" },
      ],
    });

    await expect(
      getMyWaitFreeTicketState("TENANT_001", "SERIES_ID", "session", "en")
    ).resolves.toEqual({
      ok: true,
      value: {
        nextAvailableAt: "2026-10-06T03:00:00Z",
        openUntil: new Map([["EPISODE_ID", "2026-10-08T04:00:00Z"]]),
        ready: false,
      },
    });
  });

  it.each([
    ["a rule turned off", notOffered()],
    ["a series no longer shown", new ConnectError("gone", Code.NotFound)],
    ["a rejected session", new ConnectError("no", Code.Unauthenticated)],
  ])("offers nothing for %s", async (_, error) => {
    mockGetMyTicketState.mockRejectedValueOnce(error);

    await expect(
      getMyWaitFreeTicketState("TENANT_001", "SERIES_ID", "session", "en")
    ).resolves.toEqual({ ok: true, value: null });
    expect(mockCacheLife).toHaveBeenCalledExactlyOnceWith({ stale: 30 });
  });

  it("words a failed read in the reader's language and drops the entry", async () => {
    mockGetMyTicketState.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    await expect(
      getMyWaitFreeTicketState("TENANT_001", "SERIES_ID", "session", "en")
    ).resolves.toEqual({
      message: "Your free ticket for this series could not be checked.",
      ok: false,
    });
    expect(mockCacheLife).toHaveBeenCalledWith(DROPPED_ENTRY);
  });
});
