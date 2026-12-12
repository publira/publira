// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { MarkdownContent } from "./markdown-content";

// The reader is on the English pages of a tenant whose default is Japanese, so
// an internal link only stays in English if it gains the `/en` prefix.
vi.mock("#components/locale-context", () => ({
  useLocale: () => "en",
  useTenantDefaultLocale: () => "ja",
}));

vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    ...props
  }: { children: ReactNode; href: string } & ComponentProps<"a">) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

afterEach(cleanup);

describe("MarkdownContent", () => {
  it("keeps a link to a path on the site in the reader's locale and tab", () => {
    render(
      <MarkdownContent content="Write to us from [the contact form](/contact?topic=help#form)." />
    );

    const contact = screen.getByRole("link", { name: "the contact form" });

    expect(contact.getAttribute("href")).toBe("/en/contact?topic=help#form");
    expect(contact.getAttribute("target")).toBeNull();
    expect(contact.getAttribute("rel")).toBeNull();
  });

  it("keeps a link whose author named a locale on that locale, in the same tab", () => {
    render(
      <MarkdownContent
        content={[
          "Read it [in English](/en/contact?topic=help)",
          "or [in Japanese](/ja/contact#form).",
        ].join(" ")}
      />
    );

    for (const [name, href] of [
      ["in English", "/en/contact?topic=help"],
      ["in Japanese", "/ja/contact#form"],
    ]) {
      const link = screen.getByRole("link", { name });

      expect(link.getAttribute("href")).toBe(href);
      expect(link.getAttribute("target")).toBeNull();
    }
  });

  it("leaves a path served outside the locale tree unprefixed, in the same tab", () => {
    render(
      <MarkdownContent content="[Download your data](/api/v1/my/data-export?format=zip)." />
    );

    const download = screen.getByRole("link", { name: "Download your data" });

    expect(download.getAttribute("href")).toBe(
      "/api/v1/my/data-export?format=zip"
    );
    expect(download.getAttribute("target")).toBeNull();
  });

  it("opens a link that leaves the site in a new tab, as written", () => {
    render(
      <MarkdownContent
        content={[
          "See [the guide](https://example.com/guide)",
          "and [the mirror](//mirror.example.com/guide).",
        ].join(" ")}
      />
    );

    for (const [name, href] of [
      ["the guide", "https://example.com/guide"],
      ["the mirror", "//mirror.example.com/guide"],
    ]) {
      const link = screen.getByRole("link", { name });

      expect(link.getAttribute("href")).toBe(href);
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noreferrer");
    }
  });
});
