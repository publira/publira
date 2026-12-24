// @vitest-environment jsdom

import { act, cleanup, render, screen } from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminLocaleTestProvider } from "#components/admin-locale-test-provider";
import type { EpisodeImageItem } from "#lib/episode";

import type { EpisodeReorderResult } from "../../episode-types";
import { EpisodeImagesSortableGrid } from "./episode-images-sortable-grid";

vi.mock("#lib/use-tenant-id", () => ({
  useTenantId: () => "TENANT001",
}));

vi.mock("next/image", () => ({
  // oxlint-disable-next-line next/no-img-element -- stub for the optimized image
  default: ({ alt, src }: ComponentProps<"img">) => <img alt={alt} src={src} />,
}));

vi.mock("@publira/ui-components/toast", () => ({
  useManager: () => ({ add: vi.fn() }),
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

// dnd-kit measures the cells it sorts, which jsdom cannot do, so the provider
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

vi.mock("@dnd-kit/react/sortable", () => ({
  useSortable: () => ({
    handleRef: vi.fn(),
    isDragging: false,
    ref: vi.fn(),
  }),
}));

const firstImage: EpisodeImageItem = {
  contentType: "image/webp",
  displayOrder: 1,
  fileSizeBytes: 1024n,
  height: 1600,
  id: "IMAGE001",
  imageUrl: "https://cdn.example.com/episodes/EPISODE001/1.webp",
  width: 1200,
};

const secondImage: EpisodeImageItem = {
  ...firstImage,
  displayOrder: 2,
  id: "IMAGE002",
  imageUrl: "https://cdn.example.com/episodes/EPISODE001/2.webp",
};

const REFUSAL = "The order was refused.";

const reorder = vi.fn<(formData: FormData) => Promise<EpisodeReorderResult>>();

const renderGrid = (
  canEdit: boolean,
  images: EpisodeImageItem[] = [firstImage]
) =>
  render(
    <AdminLocaleTestProvider locale="en">
      <EpisodeImagesSortableGrid
        canEdit={canEdit}
        deleteAction={vi.fn()}
        episodeId="EPISODE001-ID"
        episodePublicId="EPISODE001"
        images={images}
        reorderAction={reorder}
        seriesPublicId="SERIES001"
      />
    </AdminLocaleTestProvider>
  );

/** Drop the page `sourceId` names over the one `targetId` names. */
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

/** The page images' addresses, in the order the grid shows them. */
const shownImageUrls = () =>
  screen
    .getAllByRole<HTMLImageElement>("img")
    .map((image) => image.getAttribute("src"));

afterEach(() => {
  cleanup();
  reorder.mockReset();
});

describe("EpisodeImagesSortableGrid", () => {
  it("gives an editor a grip to move each page by, and a way to replace or delete it", () => {
    renderGrid(true);

    expect(screen.getByRole("button", { name: "Reorder page 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Replace page 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Delete page 1" })).toBeTruthy();
  });

  it("shows an auditor the pages with nothing to move them by", () => {
    renderGrid(false);

    expect(screen.getByRole("img", { name: "Page 1" })).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("sends every page in its new order, and reports a saved one nowhere", async () => {
    reorder.mockResolvedValueOnce({ ok: true });
    renderGrid(true, [firstImage, secondImage]);

    await dropOver("IMAGE002", "IMAGE001");

    const formData = reorder.mock.calls[0]?.[0];
    expect(formData?.get("tenant_id")).toBe("TENANT001");
    expect(formData?.get("episode_id")).toBe("EPISODE001-ID");
    expect(formData?.get("ordered_image_ids")).toBe(
      JSON.stringify(["IMAGE002", "IMAGE001"])
    );

    // The delete button beside each page has a region of its own.
    for (const region of screen.getAllByRole("status")) {
      expect(region.textContent).toBe("");
    }
  });

  it("puts a refused order back and says why above the grid, until one is saved", async () => {
    reorder.mockResolvedValueOnce({
      message: REFUSAL,
      ok: false,
    });
    renderGrid(true, [firstImage, secondImage]);

    await dropOver("IMAGE002", "IMAGE001");

    expect(screen.getByText(REFUSAL)).toBeTruthy();
    expect(shownImageUrls()).toEqual([
      firstImage.imageUrl,
      secondImage.imageUrl,
    ]);

    reorder.mockResolvedValueOnce({ ok: true });
    await dropOver("IMAGE002", "IMAGE001");

    expect(screen.queryByText(REFUSAL)).toBeNull();
  });
});
