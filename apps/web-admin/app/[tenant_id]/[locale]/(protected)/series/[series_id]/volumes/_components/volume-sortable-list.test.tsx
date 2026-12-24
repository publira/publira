// @vitest-environment jsdom

import { act, cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminLocaleTestProvider } from "#components/admin-locale-test-provider";

import type { VolumeReorderResult } from "../volume-types";
import { VolumeSortableList } from "./volume-sortable-list";

const reorder = vi.fn<(formData: FormData) => Promise<VolumeReorderResult>>();

vi.mock("../_lib/actions", () => ({
  reorderVolumesAction: (formData: FormData) => reorder(formData),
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

vi.mock("@dnd-kit/react/sortable", () => ({
  useSortable: () => ({
    handleRef: vi.fn(),
    isDragging: false,
    ref: vi.fn(),
  }),
}));

const renderList = () =>
  render(
    <AdminLocaleTestProvider locale="en">
      <VolumeSortableList
        rows={[
          { content: <p>Volume 1</p>, id: "VOLUME001" },
          { content: <p>Volume 2</p>, id: "VOLUME002" },
        ]}
        seriesId="SERIES001-ID"
        tenantId="TENANT001"
      />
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

const shownVolumes = () =>
  screen.getAllByText(/^Volume /u).map((row) => row.textContent);

afterEach(() => {
  cleanup();
  reorder.mockReset();
});

describe("VolumeSortableList", () => {
  it("sends the new order beside the one it was showing, and reports a saved one nowhere", async () => {
    reorder.mockResolvedValueOnce({ ok: true });
    renderList();

    await dropOver("VOLUME002", "VOLUME001");

    const formData = reorder.mock.calls[0]?.[0];
    expect(formData?.get("tenant_id")).toBe("TENANT001");
    expect(formData?.get("series_id")).toBe("SERIES001-ID");
    expect(formData?.get("expected_volume_ids")).toBe(
      JSON.stringify(["VOLUME001", "VOLUME002"])
    );
    expect(formData?.get("volume_ids")).toBe(
      JSON.stringify(["VOLUME002", "VOLUME001"])
    );
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("puts a refused order back and says why above the list, until one is saved", async () => {
    reorder.mockResolvedValueOnce({
      message: "The order was refused.",
      ok: false,
    });
    renderList();

    await dropOver("VOLUME002", "VOLUME001");

    expect(screen.getByRole("status").textContent).toContain(
      "The order was refused."
    );
    expect(shownVolumes()).toEqual(["Volume 1", "Volume 2"]);

    reorder.mockResolvedValueOnce({ ok: true });
    await dropOver("VOLUME002", "VOLUME001");

    expect(screen.getByRole("status").textContent).toBe("");
  });
});
