// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CampaignBannerManager } from "./campaign-banner-manager";

vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

// The list pulls in Server Actions, which cannot be evaluated here, and has a
// test of its own.
vi.mock("./campaign-banner-list", () => ({
  CampaignBannerList: () => null,
}));

const t = bindMessages(sharedCatalog("en"), "en");

const renderManager = ({
  canEdit = true,
  listErrorMessage,
}: {
  canEdit?: boolean;
  listErrorMessage?: string;
} = {}) =>
  render(
    <CampaignBannerManager
      banners={[]}
      canEdit={canEdit}
      listErrorMessage={listErrorMessage}
      locale="en"
      now={Temporal.Instant.from("2099-06-15T00:00:00Z")}
      tenantId="TENANT001"
      timeZone="Asia/Tokyo"
    />
  );

afterEach(() => {
  cleanup();
});

describe("CampaignBannerManager", () => {
  it("tells an editor of an empty list how to add a banner", () => {
    renderManager();

    expect(
      screen.getByText(t("admin.campaign_banners.empty_title"))
    ).toBeTruthy();
    expect(
      screen.getByText(t("admin.campaign_banners.empty_description"))
    ).toBeTruthy();
  });

  it("does not tell an auditor of an empty list to add a banner", () => {
    renderManager({ canEdit: false });

    expect(
      screen.getByText(t("admin.campaign_banners.empty_description_read_only"))
    ).toBeTruthy();
    expect(
      screen.queryByText(t("admin.campaign_banners.empty_description"))
    ).toBeNull();
  });

  it("renders the failure instead of the empty state when the read failed", () => {
    renderManager({ listErrorMessage: "The service is unavailable." });

    expect(
      screen.getByText(t("admin.campaign_banners.list_error"))
    ).toBeTruthy();
    expect(screen.getByText("The service is unavailable.")).toBeTruthy();
    expect(
      screen.queryByText(t("admin.campaign_banners.empty_title"))
    ).toBeNull();
  });
});
