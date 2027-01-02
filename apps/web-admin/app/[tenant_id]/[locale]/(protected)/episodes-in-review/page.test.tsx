// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { listEpisodesInReview } from "#lib/episode-review";
import { renderServerComponent } from "#lib/render-server-component";
import { getTenantEpisodeReviewSettings } from "#lib/tenant-episode-review-settings";

import EpisodesInReviewPage, { generateMetadata } from "./page";

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

vi.mock("#lib/locale", () => ({
  getLocale: () => Promise.resolve("en"),
}));

vi.mock("#lib/get-messages", () => ({
  getMessages: () => Promise.resolve(bindMessages(sharedCatalog("en"), "en")),
}));

vi.mock("#lib/tenant-id", () => ({
  getTenantId: () => Promise.resolve("TENANT001"),
}));

vi.mock("#lib/tenant-timezone", () => ({
  getTenantDisplayTimeZone: () => Promise.resolve("UTC"),
}));

vi.mock("#lib/episode-review", () => ({
  listEpisodesInReview: vi.fn(),
}));

vi.mock("#lib/tenant-episode-review-settings", () => ({
  getTenantEpisodeReviewSettings: vi.fn(),
}));

vi.mock("#components/message", () => ({
  Message: ({ message }: { message: MessageKey<SharedMessages> }) =>
    bindMessages(sharedCatalog("en"), "en")(message),
}));

// The Help link reads the platform's Help policy through a cached read,
// which needs the Cache Components runtime; its own tests cover it.
vi.mock("#components/console-help-link", () => ({
  ConsoleHelpLink: () => null,
}));

vi.mock("#components/tenant-role-gate", () => ({
  TenantRoleRouteSkeleton: () => null,
}));

vi.mock("./_components/episodes-in-review-list", () => ({
  EpisodesInReviewList: ({
    listErrorMessage,
    nextHref,
  }: {
    listErrorMessage?: string;
    nextHref?: string;
  }) => <p>{listErrorMessage ?? `next ${nextHref}`}</p>,
}));

const renderPage = () =>
  renderServerComponent(
    <EpisodesInReviewPage
      params={Promise.resolve({ locale: "en", tenant_id: "TENANT001" })}
      searchParams={Promise.resolve({ token: "HERE" })}
    />
  );

afterEach(() => {
  cleanup();
});

describe("EpisodesInReviewPage", () => {
  it("lists the page the URL names while the tenant requires review", async () => {
    vi.mocked(getTenantEpisodeReviewSettings).mockResolvedValue({
      episodeReviewRequired: true,
      ok: true,
    });
    vi.mocked(listEpisodesInReview).mockResolvedValue({
      episodes: [],
      nextToken: "NEXT",
      ok: true,
      previousToken: "",
    });

    await renderPage();

    expect(listEpisodesInReview).toHaveBeenCalledWith({ token: "HERE" });
    expect(screen.getByText("next ?token=NEXT")).toBeTruthy();
    await expect(generateMetadata()).resolves.toEqual({
      title: "Episodes waiting for review",
    });
  });

  it("is not found while the tenant does not require review", async () => {
    vi.mocked(getTenantEpisodeReviewSettings).mockResolvedValue({
      episodeReviewRequired: false,
      ok: true,
    });

    await expect(renderPage()).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(generateMetadata()).resolves.toEqual({
      title: "Page not found",
    });
  });

  it("reports a setting that could not be read, rather than a missing screen or a list that may wait for nothing", async () => {
    vi.mocked(getTenantEpisodeReviewSettings).mockResolvedValue({
      message: "Could not load the setting.",
      ok: false,
    });
    vi.mocked(listEpisodesInReview).mockResolvedValue({
      episodes: [],
      nextToken: "NEXT",
      ok: true,
      previousToken: "",
    });

    await renderPage();

    expect(screen.getByText("Could not load the setting.")).toBeTruthy();
    expect(screen.queryByText("next ?token=NEXT")).toBeNull();
  });

  it("reports a list that could not be read", async () => {
    vi.mocked(getTenantEpisodeReviewSettings).mockResolvedValue({
      episodeReviewRequired: true,
      ok: true,
    });
    vi.mocked(listEpisodesInReview).mockResolvedValue({
      message: "Could not connect.",
      ok: false,
    });

    await renderPage();

    expect(screen.getByText("Could not connect.")).toBeTruthy();
  });
});
