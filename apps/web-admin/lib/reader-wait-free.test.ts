import { Code, ConnectError } from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { listReaderWaitFreeStates } from "./reader-wait-free";

const { mockGetAccessToken, mockListReaderWaitFreeStates } = vi.hoisted(() => ({
  mockGetAccessToken: vi.fn(),
  mockListReaderWaitFreeStates: vi.fn(),
}));

vi.mock("./session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("./api-client", () => ({
  apiClient: {
    users: { listReaderWaitFreeStates: mockListReaderWaitFreeStates },
  },
  withSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
}));

const READER_ID = "018f0e6a-5000-7000-8000-000000000009";

const state = {
  nextAvailableAt: "2026-06-02T00:00:00Z",
  offered: true,
  openTickets: [
    {
      episodeId: "018f0e6a-5000-7000-8000-000000000101",
      episodePublicId: "EPISODE001",
      episodeTitle: "Episode 1",
      expiresAt: "2026-06-04T00:00:00Z",
    },
  ],
  seriesId: "018f0e6a-5000-7000-8000-000000000201",
  seriesPublicId: "SERIES001",
  seriesTitle: "Series 1",
};

describe("listReaderWaitFreeStates", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it("asks for the reader by primary key and maps one page", async () => {
    mockListReaderWaitFreeStates.mockResolvedValue({
      nextToken: "next-token",
      previousToken: "",
      states: [state],
    });

    const result = await listReaderWaitFreeStates(
      "TENANT001",
      "en",
      READER_ID,
      { limit: 20, token: "current-token" }
    );

    expect(mockListReaderWaitFreeStates).toHaveBeenCalledWith(
      {
        limit: 20,
        readerId: READER_ID,
        tenant: { tenantId: "TENANT001" },
        token: "current-token",
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toEqual({
      nextToken: "next-token",
      ok: true,
      previousToken: "",
      states: [state],
    });
  });

  it.each([Code.Unavailable, Code.Unimplemented])(
    "reports a read the API could not answer (%s) as a message",
    async (code) => {
      mockListReaderWaitFreeStates.mockRejectedValue(
        new ConnectError("failed", code)
      );

      expect(
        await listReaderWaitFreeStates("TENANT001", "en", READER_ID)
      ).toMatchObject({
        message: expect.stringMatching(/./u),
        ok: false,
        requiresSignIn: false,
        states: [],
      });
    }
  );

  it("throws an error nobody classified", async () => {
    const error = new ConnectError("broken", Code.Internal);
    mockListReaderWaitFreeStates.mockRejectedValue(error);

    await expect(
      listReaderWaitFreeStates("TENANT001", "en", READER_ID)
    ).rejects.toBe(error);
  });

  it("asks for a sign-in instead of reading without a session", async () => {
    mockGetAccessToken.mockResolvedValue("");

    expect(
      await listReaderWaitFreeStates("TENANT001", "en", READER_ID)
    ).toMatchObject({ ok: false, requiresSignIn: true });
    expect(mockListReaderWaitFreeStates).not.toHaveBeenCalled();
  });
});
