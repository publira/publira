// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import type * as ActionForm from "@publira/ui-components/action-form";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { EpisodeReadingLayoutForm } from "./episode-reading-layout-form";

vi.mock("#components/client-message", () => ({
  useClientMessages: () => bindMessages(sharedCatalog("en"), "en"),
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

const target = {
  episodeId: "EP001-ID",
  episodePublicId: "EP001",
  seriesPublicId: "SERIES001",
  tenantId: "TENANT001",
};

const action = () => Promise.resolve(null);

const renderForm = (
  props: Pick<
    Parameters<typeof EpisodeReadingLayoutForm>[0],
    "initialLayout" | "pageCount" | "seriesLayout"
  >
) =>
  render(
    <EpisodeReadingLayoutForm action={action} target={target} {...props} />
  );

/** What the form would post under one field name, in document order. */
const posted = (name: string) =>
  [
    ...document.querySelectorAll<HTMLInputElement>(
      `input[type="hidden"][name="${name}"]`
    ),
  ].map((input) => input.value);

/**
 * Whether a control refuses input, whichever way it says so. A native control
 * closed by its `<fieldset>` keeps `disabled` false and matches `:disabled`.
 */
const isClosed = (element: HTMLElement) =>
  element.matches(":disabled") ||
  element.getAttribute("aria-disabled") === "true" ||
  Object.hasOwn(element.dataset, "disabled");

const layoutFields = () => [
  screen.getByRole("combobox", { name: "Reading direction" }),
  screen.getByRole("combobox", { name: "Spreads start" }),
  screen.getByRole("spinbutton", { name: /Spreads start at page/u }),
];

const setForThisEpisode = async () => {
  fireEvent.click(screen.getByRole("combobox", { name: "Spreads start" }));
  fireEvent.keyDown(
    await screen.findByRole("option", { name: "Set for this episode" }),
    { key: "Enter" }
  );

  return await screen.findByRole<HTMLInputElement>("spinbutton", {
    name: /Spreads start at page/u,
  });
};

const save = { current: Promise.withResolvers<ActionForm.State>() };

afterEach(() => {
  cleanup();
  // A submission left in flight would hold back the next test's transitions.
  save.current.resolve(null);
  save.current = Promise.withResolvers<ActionForm.State>();
});

describe("EpisodeReadingLayoutForm", () => {
  // An operator should not have to open the series to learn what following it
  // means for this episode.
  it("names what the episode inherits where it overrides nothing", () => {
    renderForm({
      initialLayout: { readingDirection: "" },
      pageCount: 24,
      seriesLayout: { readingDirection: "ltr", spreadStartIndex: 1 },
    });

    expect(posted("reading_direction")).toEqual([""]);
    expect(posted("spread_start_source")).toEqual(["series"]);
    expect(
      screen.getByRole("combobox", { name: "Reading direction" }).textContent
    ).toBe("Follow the series (Left to right)");
    expect(
      screen.getByRole("combobox", { name: "Spreads start" }).textContent
    ).toBe("Follow the series (page 2)");
    expect(screen.queryByRole("spinbutton")).toBeNull();
  });

  it("opens on the overrides the episode states, bounded by its pages", () => {
    renderForm({
      initialLayout: { readingDirection: "rtl", spreadStartIndex: 0 },
      pageCount: 24,
      seriesLayout: { readingDirection: "ltr", spreadStartIndex: 1 },
    });

    expect(posted("reading_direction")).toEqual(["rtl"]);
    expect(posted("spread_start_source")).toEqual(["episode"]);

    const page = screen.getByRole<HTMLInputElement>("spinbutton", {
      name: /Spreads start at page/u,
    });

    expect(page.value).toBe("1");
    expect(page.min).toBe("1");
    expect(page.max).toBe("24");
  });

  // A series read that failed must not put a guessed value in its place.
  it("says only that it follows the series when the series could not be read", () => {
    renderForm({
      initialLayout: { readingDirection: "" },
      pageCount: 24,
    });

    expect(
      screen.getByRole("combobox", { name: "Reading direction" }).textContent
    ).toBe("Follow the series");
    expect(
      screen.getByRole("combobox", { name: "Spreads start" }).textContent
    ).toBe("Follow the series");
  });

  // The server refuses any index for an episode with no pages.
  it("says pages come first when the episode has none", () => {
    renderForm({
      initialLayout: { readingDirection: "" },
      pageCount: 0,
      seriesLayout: { readingDirection: "rtl", spreadStartIndex: 1 },
    });

    expect(
      screen.getByText(
        "Add page images before setting where this episode's spreads start."
      )
    ).toBeDefined();
  });

  it.each([
    { expected: "2", name: "the series' start page", pageCount: 24 },
    {
      expected: "2",
      name: "the series' start page when it is the episode's last page",
      pageCount: 2,
    },
    {
      expected: "1",
      name: "page 1 when the series' start page is past the last page",
      pageCount: 1,
    },
  ])(
    "opens the page field on $name once the episode sets its own",
    async ({ expected, pageCount }) => {
      renderForm({
        pageCount,
        initialLayout: { readingDirection: "" },
        seriesLayout: { readingDirection: "ltr", spreadStartIndex: 1 },
      });

      const page = await setForThisEpisode();

      expect(posted("spread_start_source")).toEqual(["episode"]);
      expect(page.value).toBe(expected);
      expect(page.max).toBe(String(pageCount));
      expect(
        screen.getByText(new RegExp(`A page from 1 to ${pageCount}\\.`, "u"))
      ).toBeDefined();
    }
  );

  it("opens the page field on page 1 when the series could not be read", async () => {
    renderForm({ initialLayout: { readingDirection: "" }, pageCount: 24 });

    const page = await setForThisEpisode();

    expect(page.value).toBe("1");
  });

  // A page list that could not be read is not an episode with no pages: the
  // choice stays open, and the server is what refuses a page past the last.
  it("leaves the page field unbounded when the page count is unknown", async () => {
    renderForm({
      initialLayout: { readingDirection: "" },
      seriesLayout: { readingDirection: "ltr", spreadStartIndex: 1 },
    });

    const page = await setForThisEpisode();

    expect(page.value).toBe("2");
    expect(page.hasAttribute("max")).toBe(false);
    expect(screen.queryByText(/A page from 1 to/u)).toBeNull();
    expect(screen.queryByText(/Add page images before setting/u)).toBeNull();
  });

  // The Action carries what the form held when it was submitted, so a change
  // made while it is in flight would sit under the success message unsaved.
  it("closes every field while the save is in flight", async () => {
    render(
      <EpisodeReadingLayoutForm
        action={() => save.current.promise}
        initialLayout={{ readingDirection: "rtl", spreadStartIndex: 2 }}
        pageCount={24}
        seriesLayout={{ readingDirection: "ltr", spreadStartIndex: 1 }}
        target={target}
      />
    );

    for (const field of layoutFields()) {
      expect(isClosed(field)).toBe(false);
    }

    fireEvent.click(screen.getByRole("button", { name: "Update page layout" }));

    await waitFor(() => {
      for (const field of layoutFields()) {
        expect(isClosed(field)).toBe(true);
      }
    });

    save.current.resolve(null);
    await waitFor(() => {
      expect(isClosed(layoutFields()[0])).toBe(false);
    });
  });
});
