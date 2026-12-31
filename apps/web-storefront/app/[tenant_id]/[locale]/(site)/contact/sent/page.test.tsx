// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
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

// `getMessages()` reads `next/root-params`, which only the Next.js compiler can
// provide. The catalog is the real one.
vi.mock("#lib/get-messages", () => ({
  getMessages: () => Promise.resolve(bindMessages(sharedCatalog("en"), "en")),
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

    expect(screen.getByText("Reference")).toBeDefined();
    expect(screen.getByText("7K3MA-9QXTB")).toBeDefined();
    expect(
      screen.getByRole("button", {
        name: "Copy the reference",
      })
    ).toBeDefined();
  });

  it.each([
    ["the server gave none", undefined],
    ["the query carries something else", "Call 0120-000-000"],
  ])("only confirms the message when %s", async (_name, reference) => {
    await renderPage(reference);

    expect(screen.getByText("Your message has been sent")).toBeDefined();
    expect(screen.queryByText("Reference")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
