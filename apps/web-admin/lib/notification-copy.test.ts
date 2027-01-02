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
        "The scheduled episode could not be published. Open the episode and try publishing again.",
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

  it.each([
    {
      case: "names who submitted an episode for review",
      description:
        "“Episode 1” (Series A) was submitted for review by Jane Doe. Open the episode to approve or return it.",
      extra: { submitter_name: "Jane Doe" },
      title: "An episode is waiting for review",
      type: "episode_review_submitted",
    },
    {
      case: "names nobody for an episode an API key submitted",
      description:
        "“Episode 1” (Series A) was submitted for review. Open the episode to approve or return it.",
      extra: {},
      title: "An episode is waiting for review",
      type: "episode_review_submitted",
    },
    {
      case: "says an approval carries a comment",
      description:
        "“Episode 1” (Series A) was approved with a comment. Open the episode to read it.",
      extra: { has_comment: true },
      title: "An episode was approved",
      type: "episode_review_approved",
    },
    {
      case: "says only that an episode was approved without one",
      description: "“Episode 1” (Series A) was approved.",
      extra: {},
      title: "An episode was approved",
      type: "episode_review_approved",
    },
  ])("$case", async ({ description, extra, title, type }) => {
    const payload = parseNotificationPayload(
      JSON.stringify({
        episode_id: "EP01",
        episode_title: "Episode 1",
        series_id: "SR01",
        series_title: "Series A",
        ...extra,
      })
    );

    await expect(notificationDisplay(type, payload, en)).resolves.toEqual({
      description,
      title,
      href: "/series/SR01/episodes/EP01",
    });
  });

  // These descriptions open with the subject, so every name the payload can
  // leave them with has to start a sentence, the ones that are not a title too.
  it.each([
    {
      description: "“Episode 1” was published.",
      payload: { episode_title: "Episode 1" },
      subject: "a titled episode",
      type: "episode_published",
    },
    {
      description: "An episode of “Series A” was published.",
      payload: { series_title: "Series A" },
      subject: "a series title alone",
      type: "episode_published",
    },
    {
      description: "The scheduled episode was published.",
      payload: {},
      subject: "neither title",
      type: "episode_published",
    },
    {
      description:
        "“Episode 1” could not be published. Open the episode and try publishing again.",
      payload: { episode_title: "Episode 1" },
      subject: "a titled episode",
      type: "episode_publish_failed",
    },
    {
      description:
        "An episode of “Series A” could not be published. Open the episode and try publishing again.",
      payload: { series_title: "Series A" },
      subject: "a series title alone",
      type: "episode_publish_failed",
    },
    {
      description:
        "The scheduled episode could not be published. Open the episode and try publishing again.",
      payload: {},
      subject: "neither title",
      type: "episode_publish_failed",
    },
    {
      description:
        "“Episode 1” was returned. Open the episode to read the comment and submit it again.",
      payload: { episode_title: "Episode 1" },
      subject: "a titled episode",
      type: "episode_review_returned",
    },
    {
      description:
        "An episode of “Series A” was returned. Open the episode to read the comment and submit it again.",
      payload: { series_title: "Series A" },
      subject: "a series title alone",
      type: "episode_review_returned",
    },
    {
      description:
        "The scheduled episode was returned. Open the episode to read the comment and submit it again.",
      payload: {},
      subject: "neither title",
      type: "episode_review_returned",
    },
  ])(
    "starts the $type copy for $subject with a capital letter",
    async ({ description, payload, type }) => {
      const display = await notificationDisplay(type, payload, en);

      expect(display.description).toBe(description);
    }
  );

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
  // subject of its own: the publication notices say "The scheduled episode",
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

  // A comment alert names the episode mid-sentence, so the name it gives an
  // untitled episode of a series stays lower case, unlike a publication's.
  it("names an untitled comment subject by its series mid-sentence", async () => {
    const display = await notificationDisplay(
      "comment_reported",
      { series_title: "Series A" },
      en
    );

    expect(display.description).toBe(
      "Readers reported comments on an episode of “Series A”."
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
