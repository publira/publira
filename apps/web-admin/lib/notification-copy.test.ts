import { describe, expect, it } from "vitest";

import {
  notificationDisplay,
  notificationHref,
  parseNotificationPayload,
} from "./notification-copy";

const en = "en" as const;

describe("parseNotificationPayload", () => {
  it("picks out only the fields it knows", () => {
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

  it("turns empty text, broken JSON and an invalid id into an empty payload", () => {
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
});

describe("notificationHref", () => {
  it("links to the edit screen with a series and an episode, and to the series with a series alone", () => {
    expect(notificationHref({ episode_id: "EP01", series_id: "SR01" })).toBe(
      "/series/SR01/episodes/EP01"
    );
    expect(notificationHref({ series_id: "SR01" })).toBe("/series/SR01");
    expect(notificationHref({ episode_id: "EP01" })).toBeUndefined();
    expect(notificationHref({})).toBeUndefined();
  });
});

describe("notificationDisplay", () => {
  it("builds the wording of a successful and a failed publication by type", async () => {
    await expect(
      notificationDisplay(
        "episode_published",
        {
          episode_title: "Episode 1",
          series_id: "SR01",
          series_title: "Series A",
        },
        en
      )
    ).resolves.toEqual({
      description: "“Episode 1” (Series A) was published.",
      href: "/series/SR01",
      title: "An episode was published",
    });

    await expect(
      notificationDisplay(
        "episode_publish_failed",
        {
          episode_id: "EP01",
          series_id: "SR01",
        },
        en
      )
    ).resolves.toEqual({
      description:
        "the scheduled episode could not be published. Open the episode and try publishing again.",
      href: "/series/SR01/episodes/EP01",
      title: "An episode could not be published",
    });

    await expect(
      notificationDisplay(
        "episode_review_returned",
        {
          episode_id: "EP01",
          episode_title: "Episode 1",
          series_id: "SR01",
          series_title: "Series A",
        },
        en
      )
    ).resolves.toEqual({
      description:
        "“Episode 1” (Series A) was returned. Open the episode to read the comment and submit it again.",
      href: "/series/SR01/episodes/EP01",
      title: "An episode was returned for changes",
    });
  });

  // The `ja` mirror of the case above. Without it a builder that ignored the
  // catalog it was handed and returned English unconditionally would still pass
  // every other assertion in this file.
  it("resolves its copy from the catalog it is given, so a ja catalog is Japanese", async () => {
    await expect(
      notificationDisplay(
        "episode_published",
        { episode_title: "Episode 1", series_title: "Series A" },
        "ja"
      )
    ).resolves.toEqual({
      description: "「Series A」の「Episode 1」を公開しました。",
      href: undefined,
      title: "エピソードが公開されました",
    });
  });

  // A comment alert stands for a window's worth of comments on one episode, so
  // it links to the moderation screen filtered to the queue it is about rather
  // than to the episode, where there is nothing to act with.
  it("sends a comment alert to the queue it is about", async () => {
    await expect(
      notificationDisplay(
        "comment_awaiting_approval",
        {
          episode_id: "EP01",
          episode_title: "Episode 1",
          series_id: "SR01",
          series_title: "Series A",
        },
        en
      )
    ).resolves.toEqual({
      description:
        "New comments on “Episode 1” (Series A) are waiting for approval.",
      href: "/comments?episode=EP01&series=SR01&status=pending",
      title: "Comments are waiting for approval",
    });

    // The report queue has no episode filter of its own, so the link opens the
    // reports still waiting.
    await expect(
      notificationDisplay(
        "comment_reported",
        {
          episode_id: "EP01",
          episode_title: "Episode 1",
        },
        en
      )
    ).resolves.toEqual({
      description: "Readers reported comments on “Episode 1”.",
      href: "/comments?report_status=open",
      title: "Comments were reported",
    });
  });

  // A payload that names neither the episode nor its series falls back to a
  // subject of its own: the publication notices say "the scheduled episode",
  // which a comment alert must not borrow.
  it("names an unnamed comment subject without calling it scheduled", async () => {
    const display = await notificationDisplay(
      "comment_awaiting_approval",
      {},
      en
    );

    expect(display.description).toBe(
      "New comments on an episode are waiting for approval."
    );
  });

  it("names a posted announcement and opens the delivery list", async () => {
    await expect(
      notificationDisplay(
        "announcement_posted",
        { announcement_title: "Scheduled maintenance" },
        en
      )
    ).resolves.toEqual({
      description: "“Scheduled maintenance” was delivered to its audience.",
      href: "/announcements",
      title: "An announcement was posted",
    });
  });

  it("keeps an unknown type as generic instead of dropping it", async () => {
    await expect(
      notificationDisplay("invite_accepted", { series_id: "SR01" }, en)
    ).resolves.toEqual({
      description: "No further details are available.",
      href: "/series/SR01",
      title: "Notification",
    });
  });
});
