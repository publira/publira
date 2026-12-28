// @vitest-environment jsdom

import { act, cleanup, render, screen } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminLocaleTestProvider } from "#components/admin-locale-test-provider";
import type { EpisodeItem } from "#lib/episode";

import type { EpisodeReorderResult } from "../episode-types";
import { EpisodeSelectionProvider } from "./episode-selection";
import { EpisodesSortableList } from "./episodes-sortable-list";

vi.mock("#lib/use-tenant-id", () => ({
  useTenantId: () => "TENANT001",
}));

vi.mock("next/link", () => ({
  default: ({ children, href }: ComponentProps<"a">) => (
    <a href={href}>{children}</a>
  ),
}));

/** A drop, as much of it as `move` reads. */
interface DropEvent {
  operation: {
    canceled: boolean;
    source: { id: string };
    target: { id: string };
  };
}

interface DropHandoff {
  drop: ((event: DropEvent) => void) | null;
}

const dnd = vi.hoisted(() => {
  const handoff: DropHandoff = { drop: null };

  return handoff;
});

// dnd-kit measures the rows it sorts, which jsdom cannot do, so the provider
// hands the drop to the test. Dragging itself is covered by the e2e suite.
vi.mock("@dnd-kit/react", () => ({
  DragDropProvider: ({
    children,
    onDragEnd,
  }: {
    children: ReactNode;
    onDragEnd: (event: DropEvent) => void;
  }) => {
    dnd.drop = onDragEnd;

    return children;
  },
}));

const useSortable = vi.hoisted(() =>
  vi.fn(() => ({
    handleRef: vi.fn(),
    isDragging: false,
    ref: vi.fn(),
  }))
);

vi.mock("@dnd-kit/react/sortable", () => ({ useSortable }));

const firstEpisode: EpisodeItem = {
  availability: "",
  eyeCatchImageUpdatedAt: "",
  eyeCatchImageVariants: [],
  id: "EPISODE001-ID",
  orderIndex: 1,
  previewPageCount: 0,
  price: 0,
  publicId: "EPISODE001",
  publishedAt: "2026-06-01T00:00:00Z",
  readingPeriodHours: 72,
  rentalPeriodHours: 0,
  rentalPrice: 0,
  reviewState: "",
  scheduledAt: "",
  status: "published",
  title: "Episode 1",
};

const episodes: EpisodeItem[] = [firstEpisode];

const reorder = vi.fn<(formData: FormData) => Promise<EpisodeReorderResult>>();

const renderList = (
  canEdit: boolean,
  items: EpisodeItem[] = episodes,
  reviewRequired = false,
  timeZone = "UTC"
) =>
  render(
    <AdminLocaleTestProvider locale="en">
      <EpisodeSelectionProvider>
        <EpisodesSortableList
          canEdit={canEdit}
          currency="JPY"
          episodes={items}
          reorderAction={reorder}
          reviewRequired={reviewRequired}
          seriesId="SERIES001-ID"
          seriesPublicId="SERIES001"
          timeZone={timeZone}
        />
      </EpisodeSelectionProvider>
    </AdminLocaleTestProvider>
  );

/** Drop the row `sourceId` names over the one `targetId` names. */
const dropOver = async (sourceId: string, targetId: string) => {
  await act(() => {
    dnd.drop?.({
      operation: {
        canceled: false,
        source: { id: sourceId },
        target: { id: targetId },
      },
    });
  });
};

afterEach(() => {
  cleanup();
  useSortable.mockClear();
  reorder.mockReset();
});

describe("EpisodesSortableList", () => {
  it("offers an editor to reorder, pick, and edit each episode", () => {
    renderList(true);

    expect(
      screen.getByRole("button", { name: "Reorder Episode 1" })
    ).toBeTruthy();
    expect(screen.getAllByRole("checkbox")).toHaveLength(2);
    expect(
      screen.getByRole("link", { name: "Edit" }).getAttribute("href")
    ).toBe("/series/SERIES001/episodes/EPISODE001");
  });

  it("makes each of an editor's rows a draggable", () => {
    renderList(true);

    expect(useSortable).toHaveBeenCalledWith(
      expect.objectContaining({ disabled: false, id: "EPISODE001-ID" })
    );
  });

  it("offers an auditor only to view each episode", () => {
    renderList(false);

    expect(screen.getByText("1. Episode 1")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(
      screen.getByRole("link", { name: "View" }).getAttribute("href")
    ).toBe("/series/SERIES001/episodes/EPISODE001");
  });

  it("lists an auditor's episodes as plain rows rather than draggables", () => {
    renderList(false);

    expect(useSortable).not.toHaveBeenCalled();

    const row = screen.getByRole("listitem");

    expect(row.hasAttribute("aria-disabled")).toBe(false);
    expect(row.hasAttribute("tabindex")).toBe(false);
    expect(screen.getByRole("list", { name: "Episodes" }).contains(row)).toBe(
      true
    );
  });

  it("marks a priced episode that opens pages before a purchase", () => {
    renderList(true, [{ ...firstEpisode, previewPageCount: 3, price: 120 }]);

    expect(screen.getByText("Preview: 3")).toBeTruthy();
  });

  it.each([
    ["a priced episode that opens none", 0, 120],
    ["a free episode, which opens its whole body", 3, 0],
  ])("does not mark %s", (_case, previewPageCount, price) => {
    renderList(true, [{ ...firstEpisode, previewPageCount, price }]);

    expect(screen.queryByText(/^Preview:/u)).toBeNull();
  });

  const scheduled: EpisodeItem = {
    ...firstEpisode,
    publishedAt: "",
    scheduledAt: "2026-12-01T00:00:00Z",
    status: "scheduled",
  };

  it.each([
    ["in_review", "In review"],
    ["returned", "Returned"],
  ] as const)(
    "marks a scheduled episode %s while the tenant requires review",
    (reviewState, label) => {
      renderList(true, [{ ...scheduled, reviewState }], true);

      expect(screen.getByText(label, { exact: true })).toBeTruthy();
    }
  );

  it.each([
    ["an editor", true],
    ["an auditor", false],
  ])(
    "shows %s the scheduled time as a wall clock in the tenant time zone",
    (_case, canEdit) => {
      renderList(canEdit, [scheduled], false, "America/Los_Angeles");

      expect(screen.getByText("Scheduled: Nov 30, 2026, 4:00 PM")).toBeTruthy();
    }
  );

  it("does not mark an episode's review while the tenant does not require it", () => {
    renderList(true, [{ ...scheduled, reviewState: "returned" }], false);

    expect(screen.queryByText("Returned", { exact: true })).toBeNull();
  });

  it("does not mark a published episode with the state its last round left", () => {
    renderList(true, [{ ...firstEpisode, reviewState: "in_review" }], true);

    expect(screen.queryByText("In review", { exact: true })).toBeNull();
  });

  const secondEpisode: EpisodeItem = {
    ...firstEpisode,
    id: "EPISODE002-ID",
    orderIndex: 2,
    publicId: "EPISODE002",
    title: "Episode 2",
  };

  it("sends the order of the page beside the one it was showing, and reports a saved one nowhere", async () => {
    reorder.mockResolvedValueOnce({ ok: true });
    renderList(true, [firstEpisode, secondEpisode]);

    await dropOver("EPISODE002-ID", "EPISODE001-ID");

    const formData = reorder.mock.calls[0]?.[0];
    expect(formData?.get("tenant_id")).toBe("TENANT001");
    expect(formData?.get("series_id")).toBe("SERIES001-ID");
    expect(formData?.get("current_episode_ids")).toBe(
      JSON.stringify(["EPISODE001-ID", "EPISODE002-ID"])
    );
    expect(formData?.get("ordered_episode_ids")).toBe(
      JSON.stringify(["EPISODE002-ID", "EPISODE001-ID"])
    );
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("puts a refused order back and says why above the list, until one is saved", async () => {
    reorder.mockResolvedValueOnce({
      message: "The order was refused.",
      ok: false,
    });
    renderList(true, [firstEpisode, secondEpisode]);

    await dropOver("EPISODE002-ID", "EPISODE001-ID");

    expect(screen.getByRole("status").textContent).toContain(
      "The order was refused."
    );
    expect(
      screen
        .getAllByRole("button", { name: /^Reorder /u })
        .map((handle) => handle.textContent)
    ).toEqual(["Reorder Episode 1", "Reorder Episode 2"]);

    reorder.mockResolvedValueOnce({ ok: true });
    await dropOver("EPISODE002-ID", "EPISODE001-ID");

    expect(screen.getByRole("status").textContent).toBe("");
  });
});
