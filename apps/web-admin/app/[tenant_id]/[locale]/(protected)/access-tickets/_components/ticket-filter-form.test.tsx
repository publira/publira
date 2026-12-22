// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import type React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { listEpisodeOptionsAction } from "#lib/access-ticket-actions";
import { listReaderOptionsAction } from "#lib/reader-options-action";
import { renderResolvedServerComponent } from "#lib/render-resolved-server-component";

import { TicketFilterForm } from "./ticket-filter-form";

vi.mock("#lib/messages", () => ({
  getMessagesFor: () =>
    Promise.resolve(bindMessages(sharedCatalog("en"), "en")),
}));

vi.mock("#lib/get-messages", () => ({
  getMessages: () => Promise.resolve(bindMessages(sharedCatalog("en"), "en")),
}));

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

vi.mock("#lib/use-tenant-id", () => ({
  useTenantId: () => "TENANT001",
}));

vi.mock("#lib/reader-options-action", () => ({
  listReaderOptionsAction: vi.fn(),
}));

vi.mock("#lib/access-ticket-actions", () => ({
  listEpisodeOptionsAction: vi.fn(),
}));

vi.mock("next/link", () => ({
  default: ({ children, href }: React.ComponentProps<"a">) => (
    <a href={href}>{children}</a>
  ),
}));

const reader = {
  email: "one@example.com",
  id: "018f0e6a-5000-7000-8000-000000000001",
  name: "Reader One",
  publicId: "READER001",
};

const series = {
  id: "018f0f90-0001-7000-8000-0000000500a1",
  publicId: "SERIES001",
  title: "Night Train",
};

const episode = {
  id: "018f0f90-0001-7000-8000-0000000e0001",
  publicId: "EPISODE001",
  title: "Departure",
};

const combobox = (name: string) => screen.getByRole("combobox", { name });

/** Types into a picker and picks the option the typing leaves. */
const pick = async (field: string, query: string, option: string) => {
  fireEvent.change(combobox(field), { target: { value: query } });
  fireEvent.keyDown(combobox(field), { key: "ArrowDown" });
  fireEvent.click(await screen.findByRole("option", { name: option }));
};

beforeEach(() => {
  vi.mocked(listReaderOptionsAction).mockResolvedValue({
    ok: true,
    readers: [reader],
  });
  vi.mocked(listEpisodeOptionsAction).mockResolvedValue({
    episodes: [episode],
    ok: true,
  });
});

afterEach(() => {
  cleanup();
});

describe("TicketFilterForm", () => {
  it("submits the reader and the episode picked by name", async () => {
    const { container } = await renderResolvedServerComponent(
      <TicketFilterForm
        filters={{
          active: false,
          episode: "",
          series: "",
          token: "",
          user: "",
          userPublicId: "",
        }}
        locale="en"
        readerTarget={{ filter: { id: "", publicId: "" } }}
        target={{
          episodeFilter: { id: "", publicId: "" },
          episodes: [],
          series: [series],
          seriesFilter: { id: "", publicId: "" },
        }}
        tenantId="TENANT001"
      />
    );

    await pick("Reader", "one", "Reader One (one@example.com)");
    await pick("Series", "night", "Night Train (SERIES001)");
    await waitFor(() => {
      expect(combobox("Episode")).toHaveProperty("disabled", false);
    });
    await pick("Episode", "depart", "Departure (EPISODE001)");

    const form = container.querySelector("form");
    expect(form && Object.fromEntries(new FormData(form).entries())).toEqual({
      active: "",
      episode: episode.id,
      series: series.id,
      user: reader.id,
      user_public_id: "READER001",
    });
  });
});
