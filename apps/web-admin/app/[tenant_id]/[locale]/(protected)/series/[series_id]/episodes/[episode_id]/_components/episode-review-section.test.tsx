// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { EpisodeReviewRoundItem } from "#lib/episode-review";

import { EpisodeReviewSection } from "./episode-review-section";

vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

afterEach(() => {
  cleanup();
});

const returned: EpisodeReviewRoundItem = {
  comment: "Page 3 is upside down.\nPlease fix it.",
  decidedAt: "2026-11-02T10:30:00Z",
  decidedByName: "Ada Admin",
  id: "ROUND1",
  state: "returned",
  submittedAt: "2026-11-01T09:00:00Z",
  submittedByName: "Eddie Editor",
};

const waiting: EpisodeReviewRoundItem = {
  comment: "",
  decidedAt: "",
  decidedByName: "",
  id: "ROUND2",
  state: "in_review",
  submittedAt: "2026-11-03T09:00:00Z",
  submittedByName: "",
};

const approved: EpisodeReviewRoundItem = {
  comment: "",
  decidedAt: "2026-11-04T10:30:00Z",
  decidedByName: "Ada Admin",
  id: "ROUND3",
  state: "approved",
  submittedAt: "2026-11-03T09:00:00Z",
  submittedByName: "Eddie Editor",
};

/**
 * The state badges beside the section's heading. A round's row shows the same
 * words, so the ones inside the list are left out.
 */
const headerBadges = () => {
  const list = screen.queryByRole("list");

  return screen
    .queryAllByText(/^(?:In review|Approved|Returned)$/u)
    .filter((badge) => !list?.contains(badge))
    .map((badge) => badge.textContent);
};

describe("EpisodeReviewSection", () => {
  it("lists every round in order, with who did what and the comment", () => {
    render(
      <EpisodeReviewSection
        locale="en"
        rounds={[returned, waiting]}
        state="in_review"
        timeZone="UTC"
      />
    );

    const [first, second] = screen.getAllByRole("listitem");

    expect(
      within(first).getByText(
        "Submitted by Eddie Editor on Nov 1, 2026, 9:00 AM"
      )
    ).toBeDefined();
    expect(
      within(first).getByText("Returned by Ada Admin on Nov 2, 2026, 10:30 AM")
    ).toBeDefined();
    expect(
      within(first).getByText(/Page 3 is upside down\.\s+Please fix it\./u)
    ).toBeDefined();
    // An account deleted since leaves the round without a name.
    expect(
      within(second).getByText("Submitted on Nov 3, 2026, 9:00 AM")
    ).toBeDefined();
    expect(
      within(second).getByText("Waiting for a Tenant admin's decision.")
    ).toBeDefined();
  });

  it("shows when a round was submitted and decided as wall clocks in the tenant time zone", () => {
    render(
      <EpisodeReviewSection
        locale="en"
        rounds={[
          {
            ...returned,
            decidedAt: "2026-11-05T03:30:00Z",
            submittedAt: "2026-11-04T02:00:00Z",
          },
        ]}
        state="returned"
        timeZone="America/Los_Angeles"
      />
    );

    expect(
      screen.getByText("Submitted by Eddie Editor on Nov 3, 2026, 6:00 PM")
    ).toBeDefined();
    expect(
      screen.getByText("Returned by Ada Admin on Nov 4, 2026, 7:30 PM")
    ).toBeDefined();
  });

  it.each([
    { badge: "In review", round: waiting, state: "in_review" },
    { badge: "Approved", round: approved, state: "approved" },
    { badge: "Returned", round: returned, state: "returned" },
  ] as const)(
    "shows the $state state beside the heading",
    ({ badge, round, state }) => {
      render(
        <EpisodeReviewSection
          locale="en"
          rounds={[round]}
          state={state}
          timeZone="UTC"
        />
      );

      expect(headerBadges()).toEqual([badge]);
    }
  );

  it.each([
    {
      badge: "In review",
      decision: /^Waiting for a Tenant admin's decision\.$/u,
      name: "a waiting round",
      round: waiting,
    },
    {
      badge: "Approved",
      decision: /^Approved by Ada Admin on /u,
      name: "an approved round",
      round: approved,
    },
    {
      badge: "Approved",
      decision: /^Approved on /u,
      name: "an approved round whose decider's account was deleted",
      round: { ...approved, decidedByName: "" },
    },
    {
      badge: "Returned",
      decision: /^Returned by Ada Admin on /u,
      name: "a returned round",
      round: returned,
    },
    {
      badge: "Returned",
      decision: /^Returned on /u,
      name: "a returned round whose decider's account was deleted",
      round: { ...returned, decidedByName: "" },
    },
  ])(
    "shows the badge and the decision of $name",
    ({ badge, decision, round }) => {
      render(
        <EpisodeReviewSection
          locale="en"
          rounds={[round]}
          state={round.state}
          timeZone="UTC"
        />
      );

      const row = within(screen.getByRole("listitem"));

      expect(row.getByText(badge)).toBeDefined();
      expect(row.getByText(decision)).toBeDefined();
    }
  );

  it("says when the episode was never submitted", () => {
    render(
      <EpisodeReviewSection locale="en" rounds={[]} state="" timeZone="UTC" />
    );

    expect(
      screen.getByText("This episode has not been submitted for review.")
    ).toBeDefined();
    expect(screen.queryByRole("list")).toBeNull();
    expect(headerBadges()).toEqual([]);
  });

  it("renders the decision controls it is given beneath the rounds", () => {
    render(
      <EpisodeReviewSection
        locale="en"
        rounds={[waiting]}
        state="in_review"
        timeZone="UTC"
      >
        <button type="button">Decide</button>
      </EpisodeReviewSection>
    );

    expect(screen.getByRole("button", { name: "Decide" })).toBeDefined();
  });
});
