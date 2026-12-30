// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FollowControl, FollowControlSkeleton } from "./follow-control";

const { mockGetMyFollowStatus } = vi.hoisted(() => ({
  mockGetMyFollowStatus: vi.fn(),
}));

// `<Message>`, `getLocale()`, and `getMessagesFor()` are async Server
// Components / root-parameter reads that only the Next.js compiler can provide.
// The catalog is the real one, so the assertions stay on the copy a reader
// actually sees.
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

vi.mock("#lib/messages", () => ({
  getMessagesFor: () =>
    Promise.resolve(bindMessages(sharedCatalog("en"), "en")),
}));

vi.mock("#lib/follow", () => ({
  getMyFollowStatus: mockGetMyFollowStatus,
}));

vi.mock("#lib/follow-actions", () => ({
  toggleFollowAction: vi.fn(),
}));

// `null` is what the provider answers while the tenant cannot be read.
vi.mock("./locale-context", () => ({
  useLocale: () => "en",
  useTenantDefaultLocale: () => null,
}));

afterEach(cleanup);

const renderControl = async () =>
  render(
    await FollowControl({
      returnTo: "/series/SERIES01",
      targetId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      targetKind: "series",
      targetName: "Published Series",
      tenantId: "TENANT_001",
    })
  );

describe("FollowControl", () => {
  it("reports a failed read in place of the control", async () => {
    mockGetMyFollowStatus.mockResolvedValueOnce({
      message: "Try again later.",
      ok: false,
    });

    await renderControl();

    expect(screen.getByText("Could not show the follow state")).toBeTruthy();
    expect(screen.getByText("Try again later.")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("sends a guest to sign in and back while the tenant cannot be read", async () => {
    mockGetMyFollowStatus.mockResolvedValueOnce({ ok: true, signedIn: false });

    await renderControl();

    const link = screen.getByRole("link", { name: /Published Series/u });

    expect(link.getAttribute("href")).toBe(
      "/en/login?returnTo=%2Fseries%2FSERIES01"
    );
    expect(link.textContent).toBe("Follow");
  });
});

describe("FollowControlSkeleton", () => {
  it("draws a placeholder the size of a button", () => {
    const { container } = render(<FollowControlSkeleton />);
    expect(container.querySelector("[aria-hidden='true']")).toBeTruthy();
  });
});
