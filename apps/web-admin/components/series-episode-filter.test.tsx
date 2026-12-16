// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import {
  cleanup,
  fireEvent,
  render as renderBase,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AdminLocaleTestProvider } from "#components/admin-locale-test-provider";
import { listEpisodeOptionsAction } from "#lib/access-ticket-actions";

import * as SeriesEpisodeFilter from "./series-episode-filter";

vi.mock("#components/client-message", () => ({
  ClientMessage: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
  useClientMessages: () => bindMessages(sharedCatalog("en"), "en"),
}));

vi.mock("#lib/access-ticket-actions", () => ({
  listEpisodeOptionsAction: vi.fn(),
}));

vi.mock("@publira/ui-components/combobox", async () => {
  const { Input } = await import("@publira/ui-components/input");

  return {
    Empty: () => null,
    Input: () => null,
    Items: () => null,
    Popup: () => null,
    // Typing picks the typed value, so one field stands in for the text box
    // and the list; the options say what the picker offers.
    Root: ({
      children,
      disabled,
      items,
      onValueChange,
      value,
    }: {
      children: ReactNode;
      disabled?: boolean;
      items: { label: string; value: string }[];
      onValueChange: (next: string) => void;
      value: string;
    }) => (
      <>
        {children}
        <Input
          aria-label={items[0]?.label}
          disabled={disabled}
          onChange={(event) => onValueChange(event.target.value)}
          value={value}
        />
        {items.map((item) => (
          <option key={item.value} value={item.value}>
            {item.label}
          </option>
        ))}
      </>
    ),
  };
});

const mockListEpisodeOptionsAction = vi.mocked(listEpisodeOptionsAction);

const SERIES_ID = "018f0f90-0001-7000-8000-0000000500a1";
const OTHER_SERIES_ID = "018f0f90-0001-7000-8000-0000000500a2";
const EPISODE_ID = "018f0f90-0001-7000-8000-0000000e0001";

const series = [
  { id: SERIES_ID, publicId: "SERIES001", title: "Night Train" },
  { id: OTHER_SERIES_ID, publicId: "SERIES002", title: "Day Boat" },
];

const episodes = [
  { id: EPISODE_ID, publicId: "EPISODE001", title: "Departure" },
];

const render = (ui: ReactNode) =>
  renderBase(ui, {
    wrapper: ({ children }) => (
      <AdminLocaleTestProvider locale="en">{children}</AdminLocaleTestProvider>
    ),
  });

const renderFilter = ({
  episodeId = "",
  seriesId = "",
  seriesNarrows,
}: {
  episodeId?: string;
  seriesId?: string;
  seriesNarrows: boolean;
}) =>
  render(
    <form>
      <SeriesEpisodeFilter.Root
        defaultEpisodeId={episodeId}
        defaultEpisodes={seriesId ? episodes : []}
        defaultSeriesId={seriesId}
        series={series}
        seriesNarrows={seriesNarrows}
        tenantId="TENANT001"
      >
        <SeriesEpisodeFilter.SeriesCombobox>
          {null}
        </SeriesEpisodeFilter.SeriesCombobox>
        <SeriesEpisodeFilter.EpisodeCombobox>
          {null}
        </SeriesEpisodeFilter.EpisodeCombobox>
      </SeriesEpisodeFilter.Root>
    </form>
  );

const submitted = (container: HTMLElement) => {
  const form = container.querySelector("form");

  return form
    ? Object.fromEntries(new FormData(form).entries())
    : Object.fromEntries([]);
};

const seriesPicker = () => screen.getByLabelText("All series");
const episodePicker = () => screen.getByLabelText("All episodes");

afterEach(() => {
  cleanup();
});

describe("SeriesEpisodeFilter", () => {
  beforeEach(() => {
    mockListEpisodeOptionsAction.mockReset();
    mockListEpisodeOptionsAction.mockResolvedValue({ episodes, ok: true });
  });

  it("starts from the series and the episode the address names, and submits their keys", () => {
    const { container } = renderFilter({
      episodeId: EPISODE_ID,
      seriesId: SERIES_ID,
      seriesNarrows: true,
    });

    expect(submitted(container)).toEqual({
      episode: EPISODE_ID,
      series: SERIES_ID,
    });
    expect(
      screen.getByRole("option", { name: "Departure (EPISODE001)" })
    ).toBeDefined();
  });

  it("offers every series by title and public_id, and submits nothing until one is picked", () => {
    const { container } = renderFilter({ seriesNarrows: true });

    expect(
      screen.getByRole("option", { name: "Night Train (SERIES001)" })
    ).toBeDefined();
    expect(episodePicker()).toHaveProperty("disabled", true);
    expect(submitted(container)).toEqual({});
  });

  it("loads the episodes of the series picked and drops the episode of the one before", async () => {
    const { container } = renderFilter({
      episodeId: EPISODE_ID,
      seriesId: SERIES_ID,
      seriesNarrows: true,
    });

    fireEvent.change(seriesPicker(), { target: { value: OTHER_SERIES_ID } });

    await waitFor(() => {
      expect(mockListEpisodeOptionsAction).toHaveBeenCalledWith(
        "TENANT001",
        OTHER_SERIES_ID,
        "en"
      );
    });
    expect(submitted(container)).toEqual({ series: OTHER_SERIES_ID });
  });

  it("submits a series that only says whose episodes are offered with an episode alone", () => {
    const { container } = renderFilter({
      seriesId: SERIES_ID,
      seriesNarrows: false,
    });

    expect(submitted(container)).toEqual({});

    fireEvent.change(episodePicker(), { target: { value: EPISODE_ID } });

    expect(submitted(container)).toEqual({
      episode: EPISODE_ID,
      series: SERIES_ID,
    });
  });

  it("shows why the episodes could not be loaded", async () => {
    mockListEpisodeOptionsAction.mockResolvedValue({
      episodes: [],
      message: "Could not load the episodes.",
      ok: false,
    });

    render(
      <SeriesEpisodeFilter.Root
        defaultEpisodeId=""
        defaultEpisodes={[]}
        defaultSeriesId=""
        series={series}
        seriesNarrows
        tenantId="TENANT001"
      >
        <SeriesEpisodeFilter.SeriesCombobox>
          {null}
        </SeriesEpisodeFilter.SeriesCombobox>
        <SeriesEpisodeFilter.EpisodeLoadError>
          Retry
        </SeriesEpisodeFilter.EpisodeLoadError>
      </SeriesEpisodeFilter.Root>
    );

    fireEvent.change(seriesPicker(), { target: { value: SERIES_ID } });

    expect(
      await screen.findByText("Could not load the episodes.")
    ).toBeDefined();
    expect(screen.getByRole("button", { name: "Retry" })).toBeDefined();
  });
});
