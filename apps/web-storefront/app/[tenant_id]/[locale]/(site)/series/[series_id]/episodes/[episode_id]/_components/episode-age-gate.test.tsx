// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { EpisodeAgeGate } from "./episode-age-gate";

vi.mock("#components/locale-context", () => ({
  useLocale: () => "en",
  useTenantDefaultLocale: () => "en",
}));

// `<Message>` resolves the locale through `next/root-params`, which only the
// Next.js compiler can provide. The catalog is the real one, so the assertions
// stay on the copy a reader actually sees.
vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

afterEach(cleanup);

const props = {
  episodePublicId: "EPISODE_001",
  locale: "en",
  seriesPublicId: "SERIES_001",
  timeZone: "Asia/Tokyo",
} as const;

/** 23:59 on Sunday 11 October in Tokyo. */
const FREE_UNTIL = "2026-10-11T14:59:00Z";

describe("EpisodeAgeGate", () => {
  it("sends a guest to sign in", () => {
    render(<EpisodeAgeGate {...props} hasBirthDate={false} signedIn={false} />);

    expect(
      screen.getByText(
        "This site checks your age before opening this work. Sign in with an account that has your date of birth."
      )
    ).toBeDefined();
    expect(screen.getByRole("link", { name: "Sign in to read" })).toBeDefined();
  });

  it("sends a reader who has given no date to their settings", () => {
    render(<EpisodeAgeGate {...props} hasBirthDate={false} signedIn />);

    expect(
      screen.getByText(
        "This site checks your age before opening this work. Add your date of birth in your settings."
      )
    ).toBeDefined();
    expect(
      screen.getByRole("link", {
        name: "Add your date of birth",
      })
    ).toBeDefined();
  });

  it("offers nothing to a reader whose own date is what stops them", () => {
    render(<EpisodeAgeGate {...props} hasBirthDate signedIn />);

    expect(
      screen.getByText("This work is not available for your age.")
    ).toBeDefined();
    expect(
      screen.queryByRole("link", {
        name: "Add your date of birth",
      })
    ).toBeNull();
    expect(screen.getByRole("link", { name: "Open the series" })).toBeDefined();
  });

  it("offers no other episode to read, since the rule closes all of them", () => {
    render(<EpisodeAgeGate {...props} hasBirthDate={false} signedIn={false} />);

    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual(
      ["Sign in to read", "Open the series"]
    );
  });

  it("says until when the episode is free while proving the age can still open it", () => {
    render(
      <EpisodeAgeGate
        {...props}
        freeUntil={FREE_UNTIL}
        hasBirthDate={false}
        signedIn={false}
      />
    );

    expect(screen.getByText("Free until Sun, Oct 11, 11:59 PM")).toBeDefined();
  });

  it("keeps the free period from a reader who is too young to be let in by it", () => {
    render(
      <EpisodeAgeGate {...props} freeUntil={FREE_UNTIL} hasBirthDate signedIn />
    );

    expect(screen.queryByText(/^Free until/u)).toBeNull();
  });
});
