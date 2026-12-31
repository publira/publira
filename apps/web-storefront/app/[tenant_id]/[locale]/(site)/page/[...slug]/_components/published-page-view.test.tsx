// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PublishedPage } from "#lib/pages";

import { PublishedPageContent } from "./published-page-view";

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

const publishedPage: PublishedPage = {
  contentMarkdown: [
    "Read the guide at https://example.com/guide before you start.",
    "",
    "The old title is ~~withdrawn~~.",
    "",
    "| Title | Year |",
    "| --- | ---: |",
    "| Example | 2020 |",
    "",
    "- [x] Done",
    "- [ ] Left",
  ].join("\n"),
  id: "page_1",
  locale: "en",
  publishedAt: "2026-01-15T00:00:00Z",
  publishedLocales: ["en"],
  slug: "/guide",
  title: "House guide",
  versionId: "version_1",
  versionNumber: 1,
};

afterEach(cleanup);

describe("PublishedPageContent", () => {
  it("renders a table, a strikethrough, a task list, and a bare URL", () => {
    render(
      <PublishedPageContent fallbackLanguage={null} page={publishedPage} />
    );

    expect(
      screen.getByRole("heading", { level: 1, name: "House guide" })
    ).toBeDefined();

    const guide = screen.getByRole("link", {
      name: "https://example.com/guide",
    });

    expect(guide.getAttribute("href")).toBe("https://example.com/guide");
    expect(guide.getAttribute("rel")).toBe("noreferrer");
    expect(guide.getAttribute("target")).toBe("_blank");

    const withdrawn = screen.getByText("withdrawn");
    expect(withdrawn.tagName).toBe("DEL");
    expect(screen.queryByText("~~withdrawn~~")).toBeNull();

    expect(screen.getByRole("columnheader", { name: "Title" })).toBeDefined();
    expect(
      screen.getByRole("columnheader", { name: "Year" }).dataset.align
    ).toBe("right");
    expect(screen.getByRole("cell", { name: "Example" })).toBeDefined();
    expect(screen.getByRole("cell", { name: "2020" }).dataset.align).toBe(
      "right"
    );
    // jsdom lays nothing out, so a wide table scrolling in its own box is only
    // visible here as the class that declares it.
    expect(screen.getByRole("table").parentElement?.className).toContain(
      "overflow-x-auto"
    );
    expect(screen.queryByText("| Title | Year |")).toBeNull();

    const done = screen.getByRole("checkbox", { name: "Done" });
    const left = screen.getByRole("checkbox", { name: "Left" });
    expect(done).toHaveProperty("disabled", true);
    expect(done).toHaveProperty("checked", true);
    expect(left).toHaveProperty("disabled", true);
    expect(left).toHaveProperty("checked", false);
    expect(done.closest("ul")?.dataset.taskList).toBe("true");
  });
});
