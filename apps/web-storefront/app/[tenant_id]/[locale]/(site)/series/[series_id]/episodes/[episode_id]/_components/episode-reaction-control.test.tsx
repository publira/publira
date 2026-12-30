// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { EpisodeReactionControl } from "./episode-reaction-control";

const { mockGetMyEpisodeRating } = vi.hoisted(() => ({
  mockGetMyEpisodeRating: vi.fn(),
}));

// `<Message>` and `getLocale()` are async Server Components / root-parameter
// reads that only the Next.js compiler can provide. The catalog is the real
// one, so the assertions stay on the copy a reader actually sees.
vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

vi.mock("#lib/locale", () => ({
  getLocale: () => Promise.resolve("en"),
}));

vi.mock("#lib/episode-rating", () => ({
  getMyEpisodeRating: mockGetMyEpisodeRating,
}));

vi.mock("#lib/episode-rating-actions", () => ({
  rateEpisodeAction: vi.fn(),
}));

// `null` is what the provider answers while the tenant cannot be read.
vi.mock("#components/locale-context", () => ({
  useLocale: () => "en",
  useTenantDefaultLocale: () => null,
}));

vi.mock("#components/client-message", () => ({
  useClientMessages: () => bindMessages(sharedCatalog("en"), "en"),
}));

afterEach(cleanup);

const renderControl = async () =>
  render(
    <div>
      {await EpisodeReactionControl({
        episodeId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
        ratingCount: 4n,
        returnTo: "/series/SERIES_001/episodes/EP_010",
        seriesPublicId: "SERIES_001",
        tenantId: "TENANT_001",
      })}
    </div>
  );

const signedInRating = {
  mode: "single",
  ok: true,
  ratingCount: 4n,
  readerCredited: false,
  readerIsStaff: false,
  score: 0,
  signedIn: true,
} as const;

describe("EpisodeReactionControl", () => {
  it("offers the reaction to a reader who is not the episode's author", async () => {
    mockGetMyEpisodeRating.mockResolvedValueOnce(signedInRating);

    await renderControl();

    expect(
      screen.getByRole("button", { name: /React to this episode/u })
    ).toBeTruthy();
  });

  it("reports a failed read in place of the reaction", async () => {
    mockGetMyEpisodeRating.mockResolvedValueOnce({
      message: "Try again later.",
      ok: false,
    });

    await renderControl();

    expect(screen.getByText("Could not show your reaction")).toBeTruthy();
    expect(screen.getByText("Try again later.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("sends a guest to sign in while the tenant cannot be read", async () => {
    mockGetMyEpisodeRating.mockResolvedValueOnce({
      ...signedInRating,
      signedIn: false,
    });

    await renderControl();

    expect(screen.getByRole("link").getAttribute("href")).toBe(
      "/en/login?returnTo=%2Fseries%2FSERIES_001%2Fepisodes%2FEP_010"
    );
  });

  it("withholds the reaction from the episode's author", async () => {
    mockGetMyEpisodeRating.mockResolvedValueOnce({
      ...signedInRating,
      readerCredited: true,
    });

    const { container } = await renderControl();

    expect(screen.queryByRole("button")).toBeNull();
    expect(container.textContent).toBe("");
  });

  it("tells a member of staff why there is no reaction in its place", async () => {
    mockGetMyEpisodeRating.mockResolvedValueOnce({
      ...signedInRating,
      readerIsStaff: true,
    });

    await renderControl();

    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
    expect(
      screen.getByText(
        "You cannot react to episodes while you hold a staff role, so your reading does not count toward the ratings readers see."
      )
    ).toBeTruthy();
  });

  it("withholds the reaction from staff credited on the episode without the notice", async () => {
    mockGetMyEpisodeRating.mockResolvedValueOnce({
      ...signedInRating,
      readerCredited: true,
      readerIsStaff: true,
    });

    const { container } = await renderControl();

    expect(container.textContent).toBe("");
  });
});
