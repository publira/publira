// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import type * as ActionForm from "@publira/ui-components/action-form";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminLocaleTestProvider } from "#components/admin-locale-test-provider";

import type { CampaignBannerListItem } from "../campaign-banner-types";
import { CampaignBannerImageForm } from "./campaign-banner-image-form";

const { mockUpdateCampaignBannerImageAction } = vi.hoisted(() => ({
  mockUpdateCampaignBannerImageAction:
    vi.fn<
      (state: ActionForm.State, formData: FormData) => Promise<ActionForm.State>
    >(),
}));

vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

vi.mock("../_lib/actions", () => ({
  updateCampaignBannerImageAction: mockUpdateCampaignBannerImageAction,
}));

// The image field is a client control, which reads its own copy from the
// catalog the console layout provides.
const EnglishConsole = ({ children }: { children: ReactNode }) => (
  <AdminLocaleTestProvider locale="en">{children}</AdminLocaleTestProvider>
);

const banner: CampaignBannerListItem = {
  altText: "Summer sale, up to 50% off",
  endsAt: "2000-01-02T00:00:00Z",
  id: "018f0e6a-6000-7000-8000-000000000001",
  imageUpdatedAt: "2099-05-01T00:00:00Z",
  imageVariants: [
    {
      contentType: "image/webp",
      fileSizeBytes: 2048n,
      height: 900,
      label: "landscape_1600w",
      url: "https://cdn.example.com/campaign-banners/BANNER001/landscape.webp",
      variantType: "landscape",
      width: 1600,
    },
  ],
  linkUrl: "/series/SERIES001",
  publicId: "BANNER001",
  published: false,
  startsAt: "2000-01-01T00:00:00Z",
};

const save = { current: Promise.withResolvers<ActionForm.State>() };

afterEach(() => {
  cleanup();
  // A submission left in flight would hold back the next test's transitions.
  save.current.resolve(null);
  save.current = Promise.withResolvers<ActionForm.State>();
});

describe("CampaignBannerImageForm", () => {
  // The API has no way to clear a banner's image, so the shared field must not
  // offer to.
  it("offers to replace the image and never to delete it", async () => {
    await act(() => {
      render(<CampaignBannerImageForm banner={banner} tenantId="TENANT001" />, {
        wrapper: EnglishConsole,
      });
    });

    expect(screen.getByLabelText("Cover image")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Delete the current cover image" })
    ).toBeNull();
  });

  // The Action reads them as the API holds them when it saves, so values this
  // form was rendered with cannot undo a change saved since.
  it("posts the banner to replace and none of its details", async () => {
    mockUpdateCampaignBannerImageAction.mockReturnValue(save.current.promise);

    await act(() => {
      render(<CampaignBannerImageForm banner={banner} tenantId="TENANT001" />, {
        wrapper: EnglishConsole,
      });
    });
    fireEvent.click(screen.getByRole("button", { name: "Update image" }));

    await waitFor(() => {
      expect(mockUpdateCampaignBannerImageAction).toHaveBeenCalledOnce();
    });

    const [[, formData]] = mockUpdateCampaignBannerImageAction.mock.calls;

    expect(formData.get("tenant_id")).toBe("TENANT001");
    expect(formData.get("campaign_banner_id")).toBe(banner.id);

    for (const name of [
      "link_url",
      "alt_text",
      "starts_at",
      "ends_at",
      "published",
      "clear_eye_catch_image",
    ]) {
      expect(formData.has(name)).toBe(false);
    }
  });
});
