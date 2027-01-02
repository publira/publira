// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderResolvedServerComponent } from "#lib/render-resolved-server-component";

import { ApprovedEpisodeNotice } from "./approved-episode-notice";

const {
  mockGetEpisode,
  mockGetTenantEpisodeReviewSettings,
  mockIsSignedInTenantEditor,
} = vi.hoisted(() => ({
  mockGetEpisode: vi.fn(),
  mockGetTenantEpisodeReviewSettings: vi.fn(),
  mockIsSignedInTenantEditor: vi.fn(),
}));

vi.mock("#lib/auth-session", () => ({
  isSignedInTenantEditor: mockIsSignedInTenantEditor,
  isSignedInTenantEditorButNotAdmin: vi.fn(),
}));

vi.mock("#lib/episode", () => ({ getEpisode: mockGetEpisode }));

vi.mock("#lib/locale", () => ({ getLocale: () => Promise.resolve("en") }));

vi.mock("#lib/tenant-episode-review-settings", () => ({
  getTenantEpisodeReviewSettings: mockGetTenantEpisodeReviewSettings,
}));

vi.mock("#lib/tenant-id", () => ({
  getTenantId: () => Promise.resolve("TENANT001"),
}));

vi.mock("#components/message", () => ({
  Message: ({ message }: { message: MessageKey<SharedMessages> }) =>
    bindMessages(sharedCatalog("en"), "en")(message),
}));

const renderNotice = () =>
  renderResolvedServerComponent(
    ApprovedEpisodeNotice({
      params: Promise.resolve({
        episode_id: "EPISODE001",
        locale: "en",
        series_id: "SERIES001",
        tenant_id: "TENANT001",
      }),
    })
  );

const notice = () => screen.queryByText(/^This episode is approved\./u);

beforeEach(() => {
  mockGetEpisode.mockResolvedValue({
    episode: { reviewState: "approved", status: "scheduled" },
    ok: true,
  });
  mockGetTenantEpisodeReviewSettings.mockResolvedValue({
    episodeReviewRequired: true,
    ok: true,
  });
  mockIsSignedInTenantEditor.mockResolvedValue(true);
});

afterEach(cleanup);

describe("ApprovedEpisodeNotice", () => {
  it("tells an editor that a change sends an approved episode back to review", async () => {
    await renderNotice();

    expect(notice()).not.toBeNull();
  });

  it.each([
    ["in review", "in_review", "scheduled"],
    ["returned", "returned", "scheduled"],
    ["a draft", "", "draft"],
    ["published", "approved", "published"],
  ])("says nothing of an episode %s", async (_, reviewState, status) => {
    mockGetEpisode.mockResolvedValue({
      episode: { reviewState, status },
      ok: true,
    });

    await renderNotice();

    expect(notice()).toBeNull();
  });

  it("says nothing while the tenant requires no review", async () => {
    mockGetTenantEpisodeReviewSettings.mockResolvedValue({
      episodeReviewRequired: false,
      ok: true,
    });

    await renderNotice();

    expect(notice()).toBeNull();
  });

  it("says nothing to an auditor, who changes nothing", async () => {
    mockIsSignedInTenantEditor.mockResolvedValue(false);

    await renderNotice();

    expect(notice()).toBeNull();
  });
});
