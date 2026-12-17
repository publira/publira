// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import type React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { EditAnnouncementFormData } from "./edit-announcement-form-data";

const { mockGetAnnouncement, mockRedirectToLoginIfSessionRejected } =
  vi.hoisted(() => ({
    mockGetAnnouncement: vi.fn(),
    mockRedirectToLoginIfSessionRejected: vi.fn(),
  }));

vi.mock("#lib/announcement", () => ({
  getAnnouncement: mockGetAnnouncement,
}));

vi.mock("#lib/auth-session", () => ({
  redirectToLoginIfSessionRejected: mockRedirectToLoginIfSessionRejected,
}));

vi.mock("#lib/locale", () => ({ getLocale: () => Promise.resolve("en") }));

vi.mock("#lib/tenant-id", () => ({
  getTenantId: () => Promise.resolve("tenant-1"),
}));

vi.mock("#components/message", () => ({
  Message: ({ message }: { message: MessageKey<SharedMessages> }) =>
    bindMessages(sharedCatalog("en"), "en")(message),
}));

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: React.ComponentProps<"a">) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

// The form, the delete control, and the Action they post to are the subjects
// of their own tests; here only the failed read is.
vi.mock("../../../_components/announcement-form-data", () => ({
  AnnouncementFormData: () => <p>Announcement form</p>,
}));

vi.mock("../../../_components/announcement-delete-button", () => ({
  AnnouncementDeleteButton: () => null,
}));

vi.mock("../../../_lib/actions", () => ({
  updateAnnouncementAction: vi.fn(),
}));

const announcementId = "018f0f90-0001-7000-8000-000000000101";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("EditAnnouncementFormData", () => {
  it("titles a failed read as the announcement's and links back to the list", async () => {
    mockGetAnnouncement.mockResolvedValue({
      message: "The announcement could not be loaded.",
      ok: false,
      requiresSignIn: false,
    });

    render(
      await EditAnnouncementFormData({
        params: Promise.resolve({ announcement_id: announcementId }),
      })
    );

    expect(mockGetAnnouncement).toHaveBeenCalledWith(
      { announcementId, tenantId: "tenant-1" },
      "en"
    );
    expect(screen.getByText("Could not display the announcement")).toBeTruthy();
    expect(
      screen.queryByText("Could not display the announcements")
    ).toBeNull();
    expect(
      screen.getByText("The announcement could not be loaded.")
    ).toBeTruthy();
    expect(
      screen
        .getByRole("link", { name: "Back to the list" })
        .getAttribute("href")
    ).toBe("/announcements");
    expect(screen.queryByText("Announcement form")).toBeNull();
  });
});
