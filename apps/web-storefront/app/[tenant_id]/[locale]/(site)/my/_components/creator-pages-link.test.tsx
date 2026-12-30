// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import { notFound } from "next/navigation";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CreatorPagesLink } from "./creator-pages-link";

const { mockGetTenantCreatorPagesEnabled, mockListMyCreators } = vi.hoisted(
  () => ({
    mockGetTenantCreatorPagesEnabled: vi.fn(),
    mockListMyCreators: vi.fn(),
  })
);

vi.mock("#lib/tenant-id", () => ({
  getTenantId: () => Promise.resolve("11111111-1111-4111-8111-111111111111"),
}));

vi.mock("#lib/locale", () => ({
  getLocale: () => Promise.resolve("en"),
}));

vi.mock("#lib/tenant", () => ({
  getTenantCreatorPagesEnabled: mockGetTenantCreatorPagesEnabled,
}));

vi.mock("#lib/creator-pages", () => ({
  listMyCreators: mockListMyCreators,
}));

// `<Message>` is an async Server Component, which the client renderer cannot
// mount. It resolves through the real catalog here, so the assertions stay on
// the copy a reader actually sees.
vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

vi.mock("#components/locale-link", () => ({
  LocaleLink: ({
    children,
    href,
    ...props
  }: { children: ReactNode; href: string } & ComponentProps<"a">) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const CREATOR_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

afterEach(cleanup);

beforeEach(() => {
  mockGetTenantCreatorPagesEnabled.mockResolvedValue(true);
});

const renderLink = async () => {
  render(<div>{await CreatorPagesLink()}</div>);
};

const link = () => screen.queryByRole("link", { name: "Your author pages" });

describe("CreatorPagesLink", () => {
  it("leads a reader linked to an Author to the first of them", async () => {
    mockListMyCreators.mockResolvedValue({
      ok: true,
      value: {
        creators: [
          {
            iconImageUrl: "",
            id: CREATOR_ID,
            name: "Night Author",
            publicId: "CREATOR00001",
          },
        ],
        salesVisible: true,
      },
    });

    await renderLink();

    expect(link()?.getAttribute("href")).toBe(`/my/creators/${CREATOR_ID}`);
  });

  it("asks nothing of the API on a tenant that shows no Author pages", async () => {
    mockGetTenantCreatorPagesEnabled.mockResolvedValue(false);

    await renderLink();

    expect(mockListMyCreators).not.toHaveBeenCalled();
    expect(link()).toBeNull();
  });

  it("leaves the link out for a reader linked to no Author", async () => {
    mockListMyCreators.mockResolvedValue({
      ok: true,
      value: { creators: [], salesVisible: true },
    });

    await renderLink();

    expect(link()).toBeNull();
  });

  it("leaves the link out, rather than taking My Page down, when the Authors cannot be read", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    mockListMyCreators.mockRejectedValue(new Error("socket hang up"));

    await renderLink();

    expect(link()).toBeNull();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("hands what Next.js throws to steer the render back to Next.js", async () => {
    let steer: unknown;

    try {
      notFound();
    } catch (error) {
      steer = error;
    }

    mockListMyCreators.mockRejectedValue(steer);

    await expect(renderLink()).rejects.toBe(steer);
  });
});
