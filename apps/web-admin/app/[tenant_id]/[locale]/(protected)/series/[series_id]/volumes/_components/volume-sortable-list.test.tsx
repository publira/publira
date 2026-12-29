// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminLocaleTestProvider } from "#components/admin-locale-test-provider";
import { dropOver } from "#components/sortable-list.testing";
import type { ReorderResult } from "#lib/reorder-form";

import { VolumeSortableList } from "./volume-sortable-list";

const reorder = vi.fn<(formData: FormData) => Promise<ReorderResult>>();

vi.mock("../_lib/actions", () => ({
  reorderVolumesAction: (formData: FormData) => reorder(formData),
}));

vi.mock("@dnd-kit/react", () => import("#components/sortable-list.testing"));

vi.mock(
  "@dnd-kit/react/sortable",
  () => import("#components/sortable-list.testing")
);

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
    expect(formData?.get("expected_ids")).toBe(
      JSON.stringify(["VOLUME001", "VOLUME002"])
    );
    expect(formData?.get("ids")).toBe(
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
