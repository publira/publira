import { describe, expect, it } from "vitest";

import {
  notificationDisplay,
  notificationHref,
  parseNotificationPayload,
} from "./notification-copy";

const JA = "ja" as const;
const EN = "en" as const;
const TIME_ZONE = "Asia/Tokyo";

describe("parseNotificationPayload", () => {
  it("keeps only the fields it knows", () => {
    expect(
      parseNotificationPayload(
        JSON.stringify({
          episode_id: "EP01",
          episode_title: "Episode 1",
          extra: "ignored",
          series_id: "SR01",
          series_title: "Series A",
        })
      )
    ).toEqual({
      episode_id: "EP01",
      episode_title: "Episode 1",
      series_id: "SR01",
      series_title: "Series A",
    });
  });

  it("reads an empty payload, broken JSON, and an ID that is not a public ID as naming nothing", () => {
    expect(parseNotificationPayload("")).toEqual({});
    expect(parseNotificationPayload("{")).toEqual({});
    expect(parseNotificationPayload("null")).toEqual({});
    expect(
      parseNotificationPayload(
        JSON.stringify({
          episode_id: "../etc",
          series_id: "SR01",
        })
      )
    ).toEqual({ series_id: "SR01" });
  });

  it("keeps a known hidden_reason and drops a category this build does not have", () => {
    expect(
      parseNotificationPayload(
        JSON.stringify({ hidden_reason: "auto_reports" })
      )
    ).toEqual({ hidden_reason: "auto_reports" });
    expect(
      parseNotificationPayload(JSON.stringify({ hidden_reason: "someday" }))
    ).toEqual({});
  });
});

describe("notificationHref", () => {
  it("links to the episode when the payload names both, to the series when it names the series alone, and nowhere otherwise", () => {
    expect(notificationHref({ episode_id: "EP01", series_id: "SR01" })).toBe(
      "/series/SR01/episodes/EP01"
    );
    expect(notificationHref({ series_id: "SR01" })).toBe("/series/SR01");
    expect(notificationHref({ episode_id: "EP01" })).toBeUndefined();
    expect(notificationHref({})).toBeUndefined();
  });
});

describe("notificationDisplay", () => {
  it("words a published episode for the reader", async () => {
    await expect(
      notificationDisplay(
        "episode_published",
        {
          episode_title: "Episode 1",
          series_id: "SR01",
          series_title: "Series A",
        },
        EN,
        TIME_ZONE
      )
    ).resolves.toEqual({
      description: "“Episode 1” (Series A) is now available.",
      href: "/series/SR01",
      title: "A new episode has been published",
    });
  });

  it("starts the new-episode sentence with a capital letter when only the series title is known", async () => {
    await expect(
      notificationDisplay(
        "episode_published",
        {
          series_id: "SR01",
          series_title: "Series A",
        },
        EN,
        TIME_ZONE
      )
    ).resolves.toEqual({
      description: "A new episode of “Series A” is now available.",
      href: "/series/SR01",
      title: "A new episode has been published",
    });
  });

  it("words the notification in the reader's locale, so the ja catalog is Japanese", async () => {
    await expect(
      notificationDisplay(
        "episode_published",
        {
          episode_title: "Chapter 1",
          series_id: "SR01",
          series_title: "Work A",
        },
        JA,
        TIME_ZONE
      )
    ).resolves.toEqual({
      description: "「Work A」の「Chapter 1」が公開されました。",
      href: "/series/SR01",
      title: "新しいエピソードが公開されました",
    });
  });

  it("tells the author their comment went live, and links to the episode", async () => {
    await expect(
      notificationDisplay(
        "comment_approved",
        {
          episode_id: "EP01",
          episode_title: "Episode 1",
          series_id: "SR01",
          series_title: "Series A",
        },
        EN,
        TIME_ZONE
      )
    ).resolves.toEqual({
      description:
        "Your comment on “Episode 1” (Series A) is now visible to everyone.",
      href: "/series/SR01/episodes/EP01",
      title: "Your comment is now public",
    });
  });

  it("names what took a comment down, per hidden_reason", async () => {
    const payload = {
      episode_id: "EP01",
      episode_title: "Episode 1",
      series_id: "SR01",
    };

    await expect(
      notificationDisplay(
        "comment_hidden",
        { ...payload, hidden_reason: "staff" as const },
        EN,
        TIME_ZONE
      )
    ).resolves.toEqual({
      description: "Your comment on “Episode 1” was removed by the operator.",
      href: "/series/SR01/episodes/EP01",
      title: "Your comment was removed",
    });

    await expect(
      notificationDisplay(
        "comment_hidden",
        { ...payload, hidden_reason: "auto_reports" as const },
        EN,
        TIME_ZONE
      )
    ).resolves.toEqual({
      description:
        "Your comment on “Episode 1” was removed after reports from other readers.",
      href: "/series/SR01/episodes/EP01",
      title: "Your comment was removed",
    });

    await expect(
      notificationDisplay("comment_hidden", payload, EN, TIME_ZONE)
    ).resolves.toEqual({
      description: "Your comment on “Episode 1” was removed.",
      href: "/series/SR01/episodes/EP01",
      title: "Your comment was removed",
    });
  });

  it("still words a comment row when the payload carries no title", async () => {
    await expect(
      notificationDisplay("comment_approved", {}, EN, TIME_ZONE)
    ).resolves.toEqual({
      description: "Your comment on an episode is now visible to everyone.",
      href: undefined,
      title: "Your comment is now public",
    });
  });

  it("names a posted announcement and opens the announcements inbox", async () => {
    await expect(
      notificationDisplay(
        "announcement_posted",
        { announcement_title: "Scheduled maintenance" },
        EN,
        TIME_ZONE
      )
    ).resolves.toEqual({
      description: "“Scheduled maintenance” was posted by the operator.",
      href: "/announcements",
      title: "A new announcement",
    });
  });

  it("keeps the announcement row on the inbox when the payload carries no title", async () => {
    await expect(
      notificationDisplay(
        "announcement_posted",
        { series_id: "SR01" },
        EN,
        TIME_ZONE
      )
    ).resolves.toEqual({
      description: "The operator posted a new announcement.",
      href: "/announcements",
      title: "A new announcement",
    });
  });

  it("names the day a ready archive expires, in the tenant's zone, and opens the account settings", async () => {
    await expect(
      notificationDisplay(
        "data_export_ready",
        parseNotificationPayload(
          JSON.stringify({ expires_at: "2026-11-09T18:00:00Z" })
        ),
        EN,
        TIME_ZONE
      )
    ).resolves.toEqual({
      description:
        "The copy of your data you asked for is ready. Download it from your account settings by Nov 10, 2026.",
      href: "/settings",
      title: "Your data is ready",
    });
  });

  it("still words a ready archive whose payload carries no expiry it can read", async () => {
    await expect(
      notificationDisplay(
        "data_export_ready",
        parseNotificationPayload(JSON.stringify({ expires_at: "next week" })),
        EN,
        TIME_ZONE
      )
    ).resolves.toEqual({
      description:
        "The copy of your data you asked for is ready. Download it from your account settings.",
      href: "/settings",
      title: "Your data is ready",
    });
  });

  it("words a kind it does not know as a plain notification instead of dropping it", async () => {
    await expect(
      notificationDisplay(
        "episode_publish_failed",
        { series_id: "SR01" },
        EN,
        TIME_ZONE
      )
    ).resolves.toEqual({
      description: "No further details.",
      href: "/series/SR01",
      title: "Notification",
    });
  });
});
