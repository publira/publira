import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockAssertSameOrigin, mockRefresh, mockSetDismissedAnnouncementId } =
  vi.hoisted(() => ({
    mockAssertSameOrigin: vi.fn(),
    mockRefresh: vi.fn(),
    mockSetDismissedAnnouncementId: vi.fn(),
  }));

vi.mock("next/cache", () => ({ refresh: mockRefresh }));

vi.mock("./csrf", () => ({ assertSameOrigin: mockAssertSameOrigin }));

vi.mock("./dismissed-announcement-cookie", () => ({
  setDismissedAnnouncementId: mockSetDismissedAnnouncementId,
}));

const announcementId = "0a000000-0000-4000-8000-000000000001";

const form = (value?: string): FormData => {
  const data = new FormData();

  if (value !== undefined) {
    data.set("announcementId", value);
  }

  return data;
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("dismissAnnouncementBannerAction", () => {
  it("remembers the closed announcement for this browser and re-renders the route", async () => {
    const { dismissAnnouncementBannerAction } =
      await import("./dismiss-announcement-action");

    await expect(
      dismissAnnouncementBannerAction(form(`  ${announcementId}  `))
    ).resolves.toBeUndefined();

    expect(mockSetDismissedAnnouncementId).toHaveBeenCalledOnce();
    expect(mockSetDismissedAnnouncementId).toHaveBeenCalledWith(announcementId);
    expect(mockRefresh).toHaveBeenCalledOnce();
  });

  it.each<[string, string | undefined]>([
    ["an id that is not a UUID", "announcement-1"],
    ["an empty id", ""],
    ["no id at all", undefined],
  ])("ignores %s without writing the cookie", async (_label, value) => {
    const { dismissAnnouncementBannerAction } =
      await import("./dismiss-announcement-action");

    await expect(
      dismissAnnouncementBannerAction(form(value))
    ).resolves.toBeUndefined();

    expect(mockSetDismissedAnnouncementId).not.toHaveBeenCalled();
    expect(mockRefresh).not.toHaveBeenCalled();
  });
});

describe("a request from another origin", () => {
  it("is refused before the cookie is written", async () => {
    mockAssertSameOrigin.mockRejectedValueOnce(
      new Error("cross-origin request")
    );

    const { dismissAnnouncementBannerAction } =
      await import("./dismiss-announcement-action");

    await expect(
      dismissAnnouncementBannerAction(form(announcementId))
    ).rejects.toThrow("cross-origin request");
    expect(mockSetDismissedAnnouncementId).not.toHaveBeenCalled();
    expect(mockRefresh).not.toHaveBeenCalled();
  });
});
