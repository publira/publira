// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderResolvedServerComponent } from "#lib/render-resolved-server-component";

import { SeriesFreeRuleGate } from "./series-free-rule-gate";

const {
  mockGetTenantEpisodeReviewSettings,
  mockIsSignedInTenantEditorButNotAdmin,
} = vi.hoisted(() => ({
  mockGetTenantEpisodeReviewSettings: vi.fn(),
  mockIsSignedInTenantEditorButNotAdmin: vi.fn(),
}));

vi.mock("#lib/auth-session", () => ({
  isSignedInTenantEditorButNotAdmin: mockIsSignedInTenantEditorButNotAdmin,
}));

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

const renderGate = () =>
  renderResolvedServerComponent(
    SeriesFreeRuleGate({ children: <button type="button">Save</button> })
  );

const expectHeld = (held: boolean) => {
  expect(
    screen.queryAllByText(/only a Tenant admin can change Free if you wait/u)
  ).toHaveLength(held ? 1 : 0);
  expect(
    screen.getByRole("button", { name: "Save" }).matches(":disabled")
  ).toBe(held);
};

beforeEach(() => {
  mockGetTenantEpisodeReviewSettings.mockResolvedValue({
    episodeReviewRequired: true,
    ok: true,
  });
  mockIsSignedInTenantEditorButNotAdmin.mockResolvedValue(true);
});

afterEach(cleanup);

describe("SeriesFreeRuleGate", () => {
  it("disables the rules for an editor while the tenant requires review", async () => {
    await renderGate();

    expectHeld(true);
    expect(mockIsSignedInTenantEditorButNotAdmin).toHaveBeenCalledWith(
      "TENANT001"
    );
  });

  it("leaves them open to a tenant admin", async () => {
    mockIsSignedInTenantEditorButNotAdmin.mockResolvedValue(false);

    await renderGate();

    expectHeld(false);
  });

  it.each([
    ["requires no review", { episodeReviewRequired: false, ok: true }],
    ["has a setting that could not be read", { message: "Failed.", ok: false }],
  ])("leaves them open while the tenant %s", async (_, settings) => {
    mockGetTenantEpisodeReviewSettings.mockResolvedValue(settings);

    await renderGate();

    expectHeld(false);
  });
});
