import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  endedSessionError,
  runRealSessionReauthOnce,
} from "#lib/auth-session.testing";

const {
  mockAssertSameOrigin,
  mockGetMyAnnouncement,
  mockMarkAllAnnouncementsAsRead,
  mockMarkAnnouncementAsRead,
  mockRedirect,
  mockRequirePublicSession,
  mockUpdateTag,
} = vi.hoisted(() => ({
  mockAssertSameOrigin: vi.fn(),
  mockGetMyAnnouncement: vi.fn(),
  mockMarkAllAnnouncementsAsRead: vi.fn(),
  mockMarkAnnouncementAsRead: vi.fn(),
  mockRedirect: vi.fn((url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
  mockRequirePublicSession: vi.fn(),
  mockUpdateTag: vi.fn(),
}));

const mockWithPublicSessionReauth = await vi.hoisted(async () => {
  const { createSessionReauthMock } = await import("#lib/auth-session.testing");

  return createSessionReauthMock();
});

vi.mock("next/cache", () => ({ updateTag: mockUpdateTag }));

vi.mock("next/headers", () => ({ cookies: () => ({ get: vi.fn() }) }));

vi.mock("next/navigation", () => ({ redirect: mockRedirect }));

vi.mock("#lib/announcements", () => ({
  announcementsCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:announcements`,
  getMyAnnouncement: mockGetMyAnnouncement,
  markAllAnnouncementsAsRead: mockMarkAllAnnouncementsAsRead,
  markAnnouncementAsRead: mockMarkAnnouncementAsRead,
}));

vi.mock("#lib/auth-session", () => ({
  requirePublicSession: mockRequirePublicSession,
  withPublicSessionReauth: mockWithPublicSessionReauth,
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("#lib/notification", () => ({
  notificationsCacheTag: (tenantId: string) =>
    `tenant:${tenantId}:notifications`,
}));

vi.mock("#lib/session", () => ({
  resolveAccessToken: () => Promise.resolve("access-token"),
}));

vi.mock("#lib/tenant", () => ({ getTenantDefaultLocale: () => "en" }));

vi.mock("#lib/tenant-locale-path", () => ({
  tenantLocalePath: (_tenantId: string, locale: string, path: string) =>
    Promise.resolve(
      path.startsWith("/") ? `/${locale}${path === "/" ? "" : path}` : path
    ),
}));

const tenantId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const announcementId = "ANN_001";
const announcementsTag = `tenant:${tenantId}:announcements`;
const notificationsTag = `tenant:${tenantId}:notifications`;

const formData = (values: Record<string, string>): FormData => {
  const data = new FormData();

  for (const [name, value] of Object.entries(values)) {
    data.set(name, value);
  }

  return data;
};

const announcementForm = (values: Record<string, string> = {}): FormData =>
  formData({ announcementId, locale: "en", tenantId, ...values });

const inboxForm = (values: Record<string, string> = {}): FormData =>
  formData({ locale: "en", tenantId, ...values });

const announcement = (linkUrl: string) => ({
  linkUrl,
  body: "The spring issue is out.",
  createdAt: "2026-04-01T00:00:00Z",
  id: announcementId,
  isRead: false,
  locale: "en",
  publishedLocales: ["en"],
  title: "Spring issue",
});

const importActions = () => import("./actions");

type ActionsModule = Awaited<ReturnType<typeof importActions>>;

const signInRedirect = () => {
  mockRequirePublicSession.mockImplementationOnce(
    (locale: string, path: string) => {
      throw new Error(`NEXT_REDIRECT:/${locale}/login?returnTo=${path}`);
    }
  );
};

beforeEach(() => {
  vi.resetModules();
  mockRequirePublicSession.mockResolvedValue("session-token");
  mockMarkAnnouncementAsRead.mockResolvedValue({ ok: true });
  mockMarkAllAnnouncementsAsRead.mockResolvedValue({ ok: true });
  mockGetMyAnnouncement.mockResolvedValue({
    ok: true,
    value: announcement("/series/SR01"),
  });
});

describe("markAnnouncementAsReadAction", () => {
  it("marks the announcement read with the reader's session and clears the inbox", async () => {
    const { markAnnouncementAsReadAction } = await import("./actions");

    await expect(
      markAnnouncementAsReadAction(null, announcementForm())
    ).resolves.toEqual({ message: "", ok: true });
    expect(mockRequirePublicSession).toHaveBeenCalledWith(
      "en",
      "/announcements",
      tenantId
    );
    expect(mockMarkAnnouncementAsRead).toHaveBeenCalledWith(
      tenantId,
      announcementId,
      "en",
      "session-token"
    );
    expect(mockUpdateTag.mock.calls).toEqual([
      [announcementsTag],
      [notificationsTag],
    ]);
  });

  it("sends a reader without a session to sign in before marking anything", async () => {
    signInRedirect();

    const { markAnnouncementAsReadAction } = await import("./actions");

    await expect(
      markAnnouncementAsReadAction(null, announcementForm())
    ).rejects.toThrow("NEXT_REDIRECT:/en/login?returnTo=/announcements");
    expect(mockMarkAnnouncementAsRead).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it.each([
    ["an empty announcement ID", { announcementId: " " }],
    [
      "an announcement ID longer than 64 characters",
      { announcementId: "A".repeat(65) },
    ],
    ["a form that names no tenant", { tenantId: "" }],
  ])("answers %s with a message and marks nothing", async (_label, values) => {
    const { markAnnouncementAsReadAction } = await import("./actions");

    await expect(
      markAnnouncementAsReadAction(null, announcementForm(values))
    ).resolves.toEqual({
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockRequirePublicSession).not.toHaveBeenCalled();
    expect(mockMarkAnnouncementAsRead).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("clears nothing when the API's failure propagates", async () => {
    mockMarkAnnouncementAsRead.mockRejectedValueOnce(new Error("bug"));

    const { markAnnouncementAsReadAction } = await import("./actions");

    await expect(
      markAnnouncementAsReadAction(null, announcementForm())
    ).rejects.toThrow("bug");
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("returns the reason the API refused and clears nothing", async () => {
    mockMarkAnnouncementAsRead.mockResolvedValueOnce({
      message: "refused",
      ok: false,
    });

    const { markAnnouncementAsReadAction } = await import("./actions");

    await expect(
      markAnnouncementAsReadAction(null, announcementForm())
    ).resolves.toEqual({
      message: "refused",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("refuses a form that names no supported locale", async () => {
    const { markAnnouncementAsReadAction } = await import("./actions");

    await expect(
      markAnnouncementAsReadAction(null, announcementForm({ locale: "xx" }))
    ).rejects.toThrow("names no supported locale");
    expect(mockMarkAnnouncementAsRead).not.toHaveBeenCalled();
  });
});

describe("markAllAnnouncementsAsReadAction", () => {
  it("marks every announcement read with the reader's session and clears the inbox", async () => {
    const { markAllAnnouncementsAsReadAction } = await import("./actions");

    await expect(
      markAllAnnouncementsAsReadAction(null, inboxForm())
    ).resolves.toEqual({ message: "", ok: true });
    expect(mockRequirePublicSession).toHaveBeenCalledWith(
      "en",
      "/announcements",
      tenantId
    );
    expect(mockMarkAllAnnouncementsAsRead).toHaveBeenCalledWith(
      tenantId,
      "en",
      "session-token"
    );
    expect(mockUpdateTag.mock.calls).toEqual([
      [announcementsTag],
      [notificationsTag],
    ]);
  });

  it("sends a reader without a session to sign in before marking anything", async () => {
    signInRedirect();

    const { markAllAnnouncementsAsReadAction } = await import("./actions");

    await expect(
      markAllAnnouncementsAsReadAction(null, inboxForm())
    ).rejects.toThrow("NEXT_REDIRECT:/en/login?returnTo=/announcements");
    expect(mockMarkAllAnnouncementsAsRead).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it.each([["a form that names no tenant", { tenantId: "" }]])(
    "answers %s with a message and marks nothing",
    async (_label, values) => {
      const { markAllAnnouncementsAsReadAction } = await import("./actions");

      await expect(
        markAllAnnouncementsAsReadAction(null, inboxForm(values))
      ).resolves.toEqual({
        message: "Please check the information you entered.",
        ok: false,
      });
      expect(mockMarkAllAnnouncementsAsRead).not.toHaveBeenCalled();
      expect(mockUpdateTag).not.toHaveBeenCalled();
    }
  );

  it("clears nothing when the API's failure propagates", async () => {
    mockMarkAllAnnouncementsAsRead.mockRejectedValueOnce(new Error("bug"));

    const { markAllAnnouncementsAsReadAction } = await import("./actions");

    await expect(
      markAllAnnouncementsAsReadAction(null, inboxForm())
    ).rejects.toThrow("bug");
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("returns the reason the API refused and clears nothing", async () => {
    mockMarkAllAnnouncementsAsRead.mockResolvedValueOnce({
      message: "refused",
      ok: false,
    });

    const { markAllAnnouncementsAsReadAction } = await import("./actions");

    await expect(
      markAllAnnouncementsAsReadAction(null, inboxForm())
    ).resolves.toEqual({
      message: "refused",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("refuses a form that names no supported locale", async () => {
    const { markAllAnnouncementsAsReadAction } = await import("./actions");

    await expect(
      markAllAnnouncementsAsReadAction(null, inboxForm({ locale: "xx" }))
    ).rejects.toThrow("names no supported locale");
    expect(mockMarkAllAnnouncementsAsRead).not.toHaveBeenCalled();
  });
});

describe("markAnnouncementAsReadAndNavigateAction", () => {
  it("marks the announcement read and opens its link in the reader's language", async () => {
    const { markAnnouncementAsReadAndNavigateAction } =
      await import("./actions");

    await expect(
      markAnnouncementAsReadAndNavigateAction(null, announcementForm())
    ).rejects.toThrow("NEXT_REDIRECT:/en/series/SR01");
    expect(mockGetMyAnnouncement).toHaveBeenCalledWith(
      tenantId,
      announcementId,
      "en",
      "session-token"
    );
    expect(mockMarkAnnouncementAsRead).toHaveBeenCalledWith(
      tenantId,
      announcementId,
      "en",
      "session-token"
    );
    expect(mockUpdateTag.mock.calls).toEqual([
      [announcementsTag],
      [notificationsTag],
    ]);
  });

  it("opens an external link unchanged", async () => {
    mockGetMyAnnouncement.mockResolvedValueOnce({
      ok: true,
      value: announcement("https://publisher.example/spring"),
    });

    const { markAnnouncementAsReadAndNavigateAction } =
      await import("./actions");

    await expect(
      markAnnouncementAsReadAndNavigateAction(null, announcementForm())
    ).rejects.toThrow("NEXT_REDIRECT:https://publisher.example/spring");
  });

  it.each([
    ["no link", ""],
    ["a link this site may not follow", "ftp://files.example/spring"],
  ])(
    "marks an announcement with %s read and stays on the inbox",
    async (_label, linkUrl) => {
      mockGetMyAnnouncement.mockResolvedValueOnce({
        ok: true,
        value: announcement(linkUrl),
      });

      const { markAnnouncementAsReadAndNavigateAction } =
        await import("./actions");

      await expect(
        markAnnouncementAsReadAndNavigateAction(null, announcementForm())
      ).resolves.toEqual({ message: "", ok: true });
      expect(mockMarkAnnouncementAsRead).toHaveBeenCalledOnce();
      expect(mockUpdateTag.mock.calls).toEqual([
        [announcementsTag],
        [notificationsTag],
      ]);
      expect(mockRedirect).not.toHaveBeenCalled();
    }
  );

  it("says an announcement the reader cannot read was not found and marks nothing", async () => {
    mockGetMyAnnouncement.mockResolvedValueOnce({ ok: true, value: null });

    const { markAnnouncementAsReadAndNavigateAction } =
      await import("./actions");

    await expect(
      markAnnouncementAsReadAndNavigateAction(null, announcementForm())
    ).resolves.toEqual({
      message:
        "The requested item could not be found. Go back and open it from the list.",
      ok: false,
    });
    expect(mockMarkAnnouncementAsRead).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("sends a reader without a session to sign in before reading anything", async () => {
    signInRedirect();

    const { markAnnouncementAsReadAndNavigateAction } =
      await import("./actions");

    await expect(
      markAnnouncementAsReadAndNavigateAction(null, announcementForm())
    ).rejects.toThrow("NEXT_REDIRECT:/en/login?returnTo=/announcements");
    expect(mockGetMyAnnouncement).not.toHaveBeenCalled();
    expect(mockMarkAnnouncementAsRead).not.toHaveBeenCalled();
  });

  it.each([
    ["an empty announcement ID", { announcementId: "" }],
    ["a form that names no tenant", { tenantId: "" }],
  ])("answers %s with a message and reads nothing", async (_label, values) => {
    const { markAnnouncementAsReadAndNavigateAction } =
      await import("./actions");

    await expect(
      markAnnouncementAsReadAndNavigateAction(null, announcementForm(values))
    ).resolves.toEqual({
      message: "Please check the information you entered.",
      ok: false,
    });
    expect(mockGetMyAnnouncement).not.toHaveBeenCalled();
    expect(mockMarkAnnouncementAsRead).not.toHaveBeenCalled();
  });

  it("clears nothing and opens nothing when marking it read fails", async () => {
    mockMarkAnnouncementAsRead.mockRejectedValueOnce(new Error("bug"));

    const { markAnnouncementAsReadAndNavigateAction } =
      await import("./actions");

    await expect(
      markAnnouncementAsReadAndNavigateAction(null, announcementForm())
    ).rejects.toThrow("bug");
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });

  it("returns the reason the API refused and clears nothing", async () => {
    mockMarkAnnouncementAsRead.mockResolvedValueOnce({
      message: "refused",
      ok: false,
    });

    const { markAnnouncementAsReadAndNavigateAction } =
      await import("./actions");

    await expect(
      markAnnouncementAsReadAndNavigateAction(null, announcementForm())
    ).resolves.toEqual({
      message: "refused",
      ok: false,
    });
    expect(mockUpdateTag).not.toHaveBeenCalled();
  });

  it("refuses a form that names no supported locale", async () => {
    const { markAnnouncementAsReadAndNavigateAction } =
      await import("./actions");

    await expect(
      markAnnouncementAsReadAndNavigateAction(
        null,
        announcementForm({ locale: "xx" })
      )
    ).rejects.toThrow("names no supported locale");
    expect(mockMarkAnnouncementAsRead).not.toHaveBeenCalled();
  });

  it("returns why the announcement could not be read and marks nothing", async () => {
    mockGetMyAnnouncement.mockResolvedValueOnce({
      message: "unreachable",
      ok: false,
    });

    const { markAnnouncementAsReadAndNavigateAction } =
      await import("./actions");

    await expect(
      markAnnouncementAsReadAndNavigateAction(null, announcementForm())
    ).resolves.toEqual({ message: "unreachable", ok: false });
    expect(mockMarkAnnouncementAsRead).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});

describe("a request from another origin", () => {
  it.each([
    [
      "markAnnouncementAsReadAction",
      async () => {
        const { markAnnouncementAsReadAction } = await import("./actions");

        return markAnnouncementAsReadAction(null, announcementForm());
      },
    ],
    [
      "markAllAnnouncementsAsReadAction",
      async () => {
        const { markAllAnnouncementsAsReadAction } = await import("./actions");

        return markAllAnnouncementsAsReadAction(null, inboxForm());
      },
    ],
    [
      "markAnnouncementAsReadAndNavigateAction",
      async () => {
        const { markAnnouncementAsReadAndNavigateAction } =
          await import("./actions");

        return markAnnouncementAsReadAndNavigateAction(
          null,
          announcementForm()
        );
      },
    ],
  ])("%s is refused before anything is sent", async (_name, run) => {
    mockAssertSameOrigin.mockRejectedValueOnce(
      new Error("cross-origin request")
    );

    await expect(run()).rejects.toThrow("cross-origin request");
    expect(mockRequirePublicSession).not.toHaveBeenCalled();
    expect(mockGetMyAnnouncement).not.toHaveBeenCalled();
    expect(mockMarkAnnouncementAsRead).not.toHaveBeenCalled();
    expect(mockMarkAllAnnouncementsAsRead).not.toHaveBeenCalled();
    expect(mockUpdateTag).not.toHaveBeenCalled();
    expect(mockRedirect).not.toHaveBeenCalled();
  });
});

describe("a session the API turns away", () => {
  const signInPath =
    "NEXT_REDIRECT:/login?returnTo=%2Fannouncements&reason=session_revoked";

  it.each([
    [
      "markAnnouncementAsReadAction",
      (loaded: ActionsModule) =>
        loaded.markAnnouncementAsReadAction(null, announcementForm()),
      mockMarkAnnouncementAsRead,
    ],
    [
      "markAllAnnouncementsAsReadAction",
      (loaded: ActionsModule) =>
        loaded.markAllAnnouncementsAsReadAction(null, inboxForm()),
      mockMarkAllAnnouncementsAsRead,
    ],
    [
      "markAnnouncementAsReadAndNavigateAction, reading the announcement,",
      (loaded: ActionsModule) =>
        loaded.markAnnouncementAsReadAndNavigateAction(
          null,
          announcementForm()
        ),
      mockGetMyAnnouncement,
    ],
  ])(
    "%s sends the reader to sign in and back to the inbox",
    async (_name, run, call) => {
      call.mockRejectedValueOnce(endedSessionError());
      await runRealSessionReauthOnce(mockWithPublicSessionReauth);
      const loaded = await importActions();

      await expect(run(loaded)).rejects.toThrow(signInPath);
      expect(mockWithPublicSessionReauth).toHaveBeenCalledExactlyOnceWith(
        "en",
        "/announcements",
        expect.any(Function),
        tenantId
      );
    }
  );

  it("markAnnouncementAsReadAndNavigateAction, marking the announcement it has read, sends the reader to sign in and back to the inbox", async () => {
    mockMarkAnnouncementAsRead.mockRejectedValueOnce(endedSessionError());
    await runRealSessionReauthOnce(mockWithPublicSessionReauth);
    await runRealSessionReauthOnce(mockWithPublicSessionReauth);
    const { markAnnouncementAsReadAndNavigateAction } = await importActions();

    await expect(
      markAnnouncementAsReadAndNavigateAction(null, announcementForm())
    ).rejects.toThrow(signInPath);

    const wrappedWith = [
      "en",
      "/announcements",
      expect.any(Function),
      tenantId,
    ];

    expect(mockWithPublicSessionReauth.mock.calls).toEqual([
      wrappedWith,
      wrappedWith,
    ]);
  });
});
