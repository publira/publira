// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { RankingAgeGate } from "./ranking-age-gate";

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

const props = { period: "weekly", rating: "r18" } as const;

describe("RankingAgeGate", () => {
  it("sends a guest to sign in and back to the ranking they asked for", () => {
    render(<RankingAgeGate {...props} hasBirthDate={false} signedIn={false} />);

    expect(
      screen.getByText(
        "This site checks your age before showing this ranking. Sign in with an account that has your date of birth."
      )
    ).toBeDefined();
    expect(
      screen.getByRole("link", { name: "Sign in" }).getAttribute("href")
    ).toContain(
      `returnTo=${encodeURIComponent("/ranking?period=weekly&rating=r18")}`
    );
  });

  it("sends a reader who has given no date to their settings", () => {
    render(<RankingAgeGate {...props} hasBirthDate={false} signedIn />);

    expect(
      screen.getByText(
        "This site checks your age before showing this ranking. Add your date of birth in your settings."
      )
    ).toBeDefined();
    expect(
      screen.getByRole("link", {
        name: "Add your date of birth",
      })
    ).toBeDefined();
  });

  it("offers only the all-ages ranking to a reader whose own date stops them", () => {
    render(<RankingAgeGate {...props} hasBirthDate signedIn />);

    expect(
      screen.getByText("This ranking is not available for your age.")
    ).toBeDefined();
    expect(
      screen.queryByRole("link", {
        name: "Add your date of birth",
      })
    ).toBeNull();
    expect(
      screen
        .getByRole("link", { name: "Show the all-ages ranking" })
        .getAttribute("href")
    ).toMatch(/\/ranking\?period=weekly$/u);
  });
});
