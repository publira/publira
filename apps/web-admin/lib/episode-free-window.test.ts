import {
  BadRequestSchema,
  Code,
  ConnectError,
} from "@publira/api-client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";

import type * as EpisodeFreeWindowModule from "./episode-free-window";

const { mockVerifyAdminPageSession } = vi.hoisted(() => ({
  mockVerifyAdminPageSession: vi.fn(() =>
    Promise.resolve({ locale: "en" as const, tenantId: "TENANT001" })
  ),
}));

vi.mock("./admin-page-session", () => ({
  verifyAdminPageSession: mockVerifyAdminPageSession,
}));

const {
  mockCacheLife,
  mockCacheTag,
  mockCreateEpisodeFreeWindow,
  mockCreateSeriesFreeWindows,
  mockDeleteEpisodeFreeWindow,
  mockGetAccessToken,
  mockListEpisodeFreeWindows,
} = vi.hoisted(() => ({
  mockCacheLife: vi.fn(),
  mockCacheTag: vi.fn(),
  mockCreateEpisodeFreeWindow: vi.fn(),
  mockCreateSeriesFreeWindows: vi.fn(),
  mockDeleteEpisodeFreeWindow: vi.fn(),
  mockGetAccessToken: vi.fn(),
  mockListEpisodeFreeWindows: vi.fn(),
}));

vi.mock("next/cache", () => ({
  cacheLife: mockCacheLife,
  cacheTag: mockCacheTag,
}));

vi.mock("./session", () => ({
  getAccessToken: mockGetAccessToken,
}));

vi.mock("./api-client", () => ({
  apiClient: {
    series: {
      createEpisodeFreeWindow: mockCreateEpisodeFreeWindow,
      createSeriesFreeWindows: mockCreateSeriesFreeWindows,
      deleteEpisodeFreeWindow: mockDeleteEpisodeFreeWindow,
      listEpisodeFreeWindows: mockListEpisodeFreeWindows,
    },
  },
  withServiceHeaders: () => ({
    headers: { Authorization: "Bearer service-token" },
  }),
  withSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
}));

const freeWindow = (
  id: string,
  startsAt: string,
  endsAt: string,
  ruleSeriesId = ""
) => ({
  createdAt: "2026-10-01T00:00:00Z",
  episodeId: "EPISODE-ID",
  episodePublicId: "EPISODE001",
  episodeTitle: "Chapter One",
  publicId: `${id}-PUBLIC`,
  seriesId: "SERIES-ID",
  seriesPublicId: "SERIES001",
  endsAt,
  id,
  ruleSeriesId,
  startsAt,
});

const fieldViolation = (field: string, code = Code.InvalidArgument) =>
  new ConnectError("refused", code, undefined, [
    { desc: BadRequestSchema, value: { fieldViolations: [{ field }] } },
  ]);

beforeEach(() => {
  vi.resetModules();
  mockGetAccessToken.mockResolvedValue("session-token");
});

describe("listEpisodeFreeWindows", () => {
  it("reads every page of one episode's windows with the service credential", async () => {
    mockListEpisodeFreeWindows
      .mockResolvedValueOnce({
        freeWindows: [
          freeWindow(
            "WINDOW2",
            "2026-10-10T00:00:00Z",
            "9999-12-31T00:00:00Z",
            "SERIES-ID"
          ),
        ],
        nextToken: "page-2",
      })
      .mockResolvedValueOnce({
        freeWindows: [
          freeWindow("WINDOW1", "2026-10-01T00:00:00Z", "2026-10-02T00:00:00Z"),
        ],
        nextToken: "",
      });

    const { listEpisodeFreeWindows } = await import("./episode-free-window");
    const result = await listEpisodeFreeWindows({ episodeId: "EPISODE-ID" });

    expect(mockListEpisodeFreeWindows).toHaveBeenNthCalledWith(
      1,
      {
        limit: 100,
        scope: { case: "episodeId", value: "EPISODE-ID" },
        tenant: { tenantId: "TENANT001" },
        token: "",
      },
      { headers: { Authorization: "Bearer service-token" } }
    );
    expect(mockCacheTag).toHaveBeenCalledWith(
      "tenant:TENANT001:episode-free-windows"
    );
    expect(mockCacheTag).toHaveBeenCalledWith("tenant:TENANT001:episodes");
    // The free-after worker's windows and an API key's episode title reach the
    // list through the tag publira server drops for both.
    expect(mockCacheTag).toHaveBeenCalledWith("tenant:TENANT001:series:detail");
    expect(mockCacheLife).not.toHaveBeenCalled();
    expect(result).toEqual({
      freeWindows: [
        {
          endsAt: "9999-12-31T00:00:00Z",
          episodeId: "EPISODE-ID",
          episodePublicId: "EPISODE001",
          episodeTitle: "Chapter One",
          id: "WINDOW2",
          ruleSeriesId: "SERIES-ID",
          startsAt: "2026-10-10T00:00:00Z",
        },
        {
          endsAt: "2026-10-02T00:00:00Z",
          episodeId: "EPISODE-ID",
          episodePublicId: "EPISODE001",
          episodeTitle: "Chapter One",
          id: "WINDOW1",
          ruleSeriesId: "",
          startsAt: "2026-10-01T00:00:00Z",
        },
      ],
      ok: true,
    });
  });

  it("reports a failed read instead of an empty list", async () => {
    mockListEpisodeFreeWindows.mockRejectedValue(
      new ConnectError("down", Code.Unavailable)
    );

    const { listEpisodeFreeWindows } = await import("./episode-free-window");
    const result = await listEpisodeFreeWindows({ episodeId: "EPISODE-ID" });

    expect(result.ok).toBe(false);
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("reports a list whose nextToken repeats itself as failed instead of partial", async () => {
    mockListEpisodeFreeWindows
      .mockResolvedValueOnce({
        freeWindows: [
          freeWindow("WINDOW2", "2026-10-10T00:00:00Z", "2026-10-11T00:00:00Z"),
        ],
        nextToken: "page-2",
      })
      .mockResolvedValueOnce({
        freeWindows: [
          freeWindow("WINDOW1", "2026-10-01T00:00:00Z", "2026-10-02T00:00:00Z"),
        ],
        nextToken: "page-2",
      });

    const { listEpisodeFreeWindows } = await import("./episode-free-window");
    const result = await listEpisodeFreeWindows({ episodeId: "EPISODE-ID" });

    expect(result).toEqual({
      message:
        "Could not load the free reading periods. Please try again later.",
      ok: false,
    });
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });

  it("confirms the operator of the screen's tenant before reading anything", async () => {
    const redirect = new Error("NEXT_REDIRECT");
    mockVerifyAdminPageSession.mockRejectedValueOnce(redirect);

    const { listEpisodeFreeWindows } = await import("./episode-free-window");

    await expect(
      listEpisodeFreeWindows({ episodeId: "EPISODE-ID" })
    ).rejects.toBe(redirect);
    expect(mockListEpisodeFreeWindows).not.toHaveBeenCalled();
  });

  it("throws an error it cannot classify only outside the cache scope", async () => {
    mockListEpisodeFreeWindows.mockRejectedValueOnce(
      new ConnectError("boom", Code.Internal)
    );

    const { listEpisodeFreeWindows } = await import("./episode-free-window");

    await expect(
      listEpisodeFreeWindows({ episodeId: "EPISODE-ID" })
    ).rejects.toThrow(Error);
    expect(mockCacheLife).toHaveBeenCalledWith({
      expire: 0,
      revalidate: 0,
      stale: 0,
    });
  });
});

describe("createEpisodeFreeWindow", () => {
  it("sends the period with the operator's session", async () => {
    mockCreateEpisodeFreeWindow.mockResolvedValue({
      freeWindow: freeWindow(
        "WINDOW1",
        "2026-10-10T00:00:00Z",
        "2026-10-11T00:00:00Z"
      ),
    });

    const { createEpisodeFreeWindow } = await import("./episode-free-window");

    const result = await createEpisodeFreeWindow(
      {
        endsAt: "2026-10-11T00:00:00Z",
        episodeId: "EPISODE-ID",
        startsAt: "2026-10-10T00:00:00Z",
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(mockCreateEpisodeFreeWindow).toHaveBeenCalledWith(
      {
        endsAt: "2026-10-11T00:00:00Z",
        episodeId: "EPISODE-ID",
        startsAt: "2026-10-10T00:00:00Z",
        tenant: { tenantId: "TENANT001" },
      },
      { headers: { Authorization: "Bearer session-token" } }
    );
    expect(result).toMatchObject({ freeWindow: { id: "WINDOW1" }, ok: true });
  });

  it("words an overlap as one the editor can fix by choosing another period", async () => {
    mockCreateEpisodeFreeWindow.mockRejectedValue(
      new ConnectError("overlap", Code.FailedPrecondition)
    );

    const { createEpisodeFreeWindow } = await import("./episode-free-window");

    const result = await createEpisodeFreeWindow(
      {
        endsAt: "2026-10-11T00:00:00Z",
        episodeId: "EPISODE-ID",
        startsAt: "2026-10-10T00:00:00Z",
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(result).toEqual({
      message:
        "The period overlaps a free reading period that is already scheduled. Choose another period or delete the existing one.",
      ok: false,
    });
  });

  it.each(["starts_at", "ends_at"])(
    "words a refused %s as a period error",
    async (field) => {
      mockCreateEpisodeFreeWindow.mockRejectedValue(fieldViolation(field));

      const { createEpisodeFreeWindow } = await import("./episode-free-window");

      const result = await createEpisodeFreeWindow(
        {
          endsAt: "2026-10-10T00:00:00Z",
          episodeId: "EPISODE-ID",
          startsAt: "2026-10-11T00:00:00Z",
          tenantId: "TENANT001",
        },
        "en"
      );

      expect(result).toEqual({
        message:
          "Enter an end that is after the start and still in the future.",
        ok: false,
      });
    }
  );
});

describe("a schedule for a record that is gone", () => {
  const period = {
    endsAt: "2026-10-11T00:00:00Z",
    startsAt: "2026-10-10T00:00:00Z",
    tenantId: "TENANT001",
  };

  it("says the episode is gone when the API names the episode", async () => {
    mockCreateEpisodeFreeWindow.mockRejectedValue(
      fieldViolation("episode_id", Code.NotFound)
    );

    const { createEpisodeFreeWindow } = await import("./episode-free-window");

    await expect(
      createEpisodeFreeWindow({ ...period, episodeId: "EPISODE-ID" }, "en")
    ).resolves.toEqual({
      message: "The episode could not be found. Reload the page and try again.",
      ok: false,
    });
  });

  it("says the series is gone when the API names the series", async () => {
    mockCreateSeriesFreeWindows.mockRejectedValue(
      fieldViolation("series_id", Code.NotFound)
    );

    const { createSeriesFreeWindows } = await import("./episode-free-window");

    await expect(
      createSeriesFreeWindows({ ...period, seriesId: "SERIES-ID" }, "en")
    ).resolves.toEqual({
      message:
        "The series could not be found. Reload the screen and try again.",
      ok: false,
    });
  });
});

describe("createSeriesFreeWindows", () => {
  it("names the chosen episodes, and none for the whole series", async () => {
    mockCreateSeriesFreeWindows.mockResolvedValue({ freeWindows: [] });

    const { createSeriesFreeWindows } = await import("./episode-free-window");
    await createSeriesFreeWindows(
      {
        endsAt: "2026-10-11T00:00:00Z",
        episodeIds: ["EP1", "EP2"],
        seriesId: "SERIES-ID",
        startsAt: "2026-10-10T00:00:00Z",
        tenantId: "TENANT001",
      },
      "en"
    );
    await createSeriesFreeWindows(
      {
        endsAt: "2026-10-11T00:00:00Z",
        seriesId: "SERIES-ID",
        startsAt: "2026-10-10T00:00:00Z",
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(mockCreateSeriesFreeWindows.mock.calls.map(([req]) => req)).toEqual([
      expect.objectContaining({ episodeIds: ["EP1", "EP2"] }),
      expect.objectContaining({ episodeIds: [] }),
    ]);
  });

  it.each([
    [
      "starts_at",
      "Enter an end that is after the start and still in the future.",
    ],
    [
      "episode_ids",
      "One of the chosen episodes is no longer in this series. Reload the page and try again.",
    ],
  ])("words a refused %s for the editor", async (field, message) => {
    mockCreateSeriesFreeWindows.mockRejectedValue(fieldViolation(field));

    const { createSeriesFreeWindows } = await import("./episode-free-window");

    const result = await createSeriesFreeWindows(
      {
        endsAt: "2026-10-11T00:00:00Z",
        episodeIds: ["EP1", "EP2"],
        seriesId: "SERIES-ID",
        startsAt: "2026-10-10T00:00:00Z",
        tenantId: "TENANT001",
      },
      "en"
    );

    expect(result).toEqual({ message, ok: false });
  });
});

describe("deleteEpisodeFreeWindow", () => {
  it("reports a delete that removed the window", async () => {
    mockDeleteEpisodeFreeWindow.mockResolvedValue({});

    const { deleteEpisodeFreeWindow } = await import("./episode-free-window");

    const result = await deleteEpisodeFreeWindow(
      { freeWindowId: "WINDOW1", tenantId: "TENANT001" },
      "en"
    );

    expect(result).toEqual({ alreadyDeleted: false, ok: true });
  });

  // Another operator deleted it first, or an earlier attempt committed and
  // lost its response: the window is gone either way, as the delete asked.
  it("treats a window that is already gone as deleted", async () => {
    mockDeleteEpisodeFreeWindow.mockRejectedValue(
      new ConnectError("gone", Code.NotFound)
    );

    const { deleteEpisodeFreeWindow } = await import("./episode-free-window");

    const result = await deleteEpisodeFreeWindow(
      { freeWindowId: "WINDOW1", tenantId: "TENANT001" },
      "en"
    );

    expect(result).toEqual({ alreadyDeleted: true, ok: true });
  });

  it("does not read a refused permission as a window that is gone", async () => {
    mockDeleteEpisodeFreeWindow.mockRejectedValue(
      new ConnectError("denied", Code.PermissionDenied)
    );

    const { deleteEpisodeFreeWindow } = await import("./episode-free-window");

    const result = await deleteEpisodeFreeWindow(
      { freeWindowId: "WINDOW1", tenantId: "TENANT001" },
      "en"
    );

    expect(result).toMatchObject({ ok: false });
  });
});

describe("every write", () => {
  const writes: [
    name: string,
    rpc: Mock,
    write: (lib: typeof EpisodeFreeWindowModule) => Promise<{ ok: boolean }>,
  ][] = [
    [
      "createEpisodeFreeWindow",
      mockCreateEpisodeFreeWindow,
      (lib) =>
        lib.createEpisodeFreeWindow(
          {
            endsAt: "2026-10-02T00:00:00Z",
            episodeId: "EPISODE-ID",
            startsAt: "2026-10-01T00:00:00Z",
            tenantId: "TENANT001",
          },
          "en"
        ),
    ],
    [
      "createSeriesFreeWindows",
      mockCreateSeriesFreeWindows,
      (lib) =>
        lib.createSeriesFreeWindows(
          {
            endsAt: "2026-10-02T00:00:00Z",
            seriesId: "SERIES-ID",
            startsAt: "2026-10-01T00:00:00Z",
            tenantId: "TENANT001",
          },
          "en"
        ),
    ],
    [
      "deleteEpisodeFreeWindow",
      mockDeleteEpisodeFreeWindow,
      (lib) =>
        lib.deleteEpisodeFreeWindow(
          { freeWindowId: "WINDOW1", tenantId: "TENANT001" },
          "en"
        ),
    ],
  ];

  beforeEach(() => {
    vi.resetModules();
    mockGetAccessToken.mockResolvedValue("session-token");
  });

  it.each(writes)(
    "%s answers a missing session without calling the API",
    async (_, rpc, write) => {
      mockGetAccessToken.mockResolvedValue("");

      const result = await write(await import("./episode-free-window"));

      expect(result).toMatchObject({
        message: "Your session is no longer valid. Please sign in again.",
        ok: false,
      });
      expect(rpc).not.toHaveBeenCalled();
    }
  );

  it.each(writes)(
    "%s rethrows a session the API rejects",
    async (_, rpc, write) => {
      const error = new ConnectError("session expired", Code.Unauthenticated);
      rpc.mockRejectedValueOnce(error);

      await expect(write(await import("./episode-free-window"))).rejects.toBe(
        error
      );
    }
  );

  it.each(writes)(
    "%s rethrows an error it cannot classify",
    async (_, rpc, write) => {
      const error = new ConnectError("boom", Code.Internal);
      rpc.mockRejectedValueOnce(error);

      await expect(write(await import("./episode-free-window"))).rejects.toBe(
        error
      );
    }
  );
});
