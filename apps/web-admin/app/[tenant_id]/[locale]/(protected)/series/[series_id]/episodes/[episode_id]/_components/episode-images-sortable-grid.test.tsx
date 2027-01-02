// @vitest-environment jsdom

import type { PageThumbnail } from "@publira/comic-viewer-shell/page-thumbnail";
import { cleanup, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminLocaleTestProvider } from "#components/admin-locale-test-provider";
import { ClientMessage } from "#components/client-message";
import { dropOver } from "#components/sortable-list.testing";
import type { EpisodeImageItem } from "#lib/episode";

import type { EpisodeImageReorderResult } from "../episode-edit-types";
import { EpisodeImagesSortableGrid } from "./episode-images-sortable-grid";

const { mockAddToast } = vi.hoisted(() => ({ mockAddToast: vi.fn() }));

vi.mock("#lib/use-tenant-id", () => ({
  useTenantId: () => "TENANT001",
}));

vi.mock("next/image", () => ({
  // oxlint-disable-next-line next/no-img-element -- stub for the optimized image
  default: ({ alt, src }: ComponentProps<"img">) => <img alt={alt} src={src} />,
}));

vi.mock("@publira/comic-viewer-shell/page-thumbnail", () => ({
  PageThumbnail: ({
    "aria-label": ariaLabel,
  }: ComponentProps<typeof PageThumbnail>) => (
    // oxlint-disable-next-line next/no-img-element -- stub for the composed page
    <img alt={ariaLabel} src="composed" />
  ),
}));

vi.mock("@publira/ui-components/toast", () => ({
  useManager: () => ({ add: mockAddToast }),
}));

vi.mock("@dnd-kit/react", () => import("#components/sortable-list.testing"));

vi.mock(
  "@dnd-kit/react/sortable",
  () => import("#components/sortable-list.testing")
);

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

const reorder =
  vi.fn<(formData: FormData) => Promise<EpisodeImageReorderResult>>();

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
        images={images}
        reorderAction={reorder}
      />
    </AdminLocaleTestProvider>
  );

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

  it("composes a page delivered as shuffled tiles, with the same controls", () => {
    renderGrid(true, [
      { ...firstImage, imageUrl: "/images/episodes/1?puzzle=1&t=token" },
      secondImage,
    ]);

    expect(screen.getByRole("img", { name: "Page 1" })).toBeTruthy();
    expect(shownImageUrls()).toEqual(["composed", secondImage.imageUrl]);
    expect(screen.getByRole("button", { name: "Reorder page 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Replace page 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Delete page 1" })).toBeTruthy();
  });

  it("sends every page in its new order, and reports a saved one nowhere", async () => {
    reorder.mockResolvedValueOnce({ ok: true, reviewReopened: false });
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

    expect(mockAddToast).not.toHaveBeenCalled();
  });

  it("says that a new order put an approved episode back in review", async () => {
    reorder.mockResolvedValueOnce({ ok: true, reviewReopened: true });
    renderGrid(true, [firstImage, secondImage]);

    await dropOver("IMAGE002", "IMAGE001");

    expect(mockAddToast).toHaveBeenCalledExactlyOnceWith({
      title: <ClientMessage message="admin.series.episodes.review.reopened" />,
      type: "success",
    });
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

    reorder.mockResolvedValueOnce({ ok: true, reviewReopened: false });
    await dropOver("IMAGE002", "IMAGE001");

    expect(screen.queryByText(REFUSAL)).toBeNull();
  });
});
