// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { resolveServerTree } from "#components/resolve-server-tree.testing";

import ContactSentPage from "./page";

vi.mock("#lib/tenant-id", () => ({
  getTenantId: () => Promise.resolve("11111111-1111-4111-8111-111111111111"),
}));

vi.mock("#lib/locale", () => ({
  getLocale: () => Promise.resolve("en"),
}));

vi.mock("#lib/get-messages", () => ({
  getMessages: () => Promise.resolve((key: string) => key),
}));

vi.mock("#lib/tenant", () => ({
  getTenantSiteLabel: () => Promise.resolve("Site"),
}));

vi.mock("#lib/page-alternates", () => ({
  getPageAlternates: (path: string) => Promise.resolve({ canonical: path }),
}));

vi.mock("#lib/site-open-graph-card", () => ({
  getSiteOpenGraphCard: () =>
    Promise.resolve({ description: "", image: undefined, siteName: "Site" }),
}));

vi.mock("#components/message", () => ({
  Message: ({ message }: { message: string }) => message,
}));

vi.mock("#components/locale-link", () => ({
  LocaleLink: ({ children, href }: { children: string; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

afterEach(cleanup);

const renderPage = async (reference?: string) => {
  render(
    await resolveServerTree(
      ContactSentPage({
        params: Promise.resolve({
          locale: "en",
          tenant_id: "11111111-1111-4111-8111-111111111111",
        }),
        searchParams: Promise.resolve({ reference }),
      })
    )
  );
};

describe("ContactSentPage", () => {
  it("shows the reference with a control that copies it", async () => {
    await renderPage("7K3MA-9QXTB");

    expect(screen.getByText("7K3MA-9QXTB")).toBeDefined();
    expect(
      screen.getByRole("button", {
        name: "storefront.contact.sent_reference_copy",
      })
    ).toBeDefined();
  });

  it.each([
    ["the server gave none", undefined],
    ["the query carries something else", "Call 0120-000-000"],
  ])("only confirms the message when %s", async (_name, reference) => {
    await renderPage(reference);

    expect(screen.getByText("storefront.contact.sent_heading")).toBeDefined();
    expect(
      screen.queryByText("storefront.contact.sent_reference_label")
    ).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
