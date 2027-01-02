// @vitest-environment jsdom

import type * as ActionForm from "@publira/ui-components/action-form";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminLocaleTestProvider } from "#components/admin-locale-test-provider";

import { EpisodeFreeWindowsDialog } from "./episode-free-windows-dialog";
import {
  EpisodeSelectionProvider,
  useEpisodeSelection,
} from "./episode-selection";

vi.mock("#lib/use-tenant-id", () => ({
  useTenantId: () => "TENANT001",
}));

vi.mock("@publira/ui-components/toast", () => ({
  useManager: () => ({ add: vi.fn() }),
}));

/** How many episodes the list holds checked, read outside the dialog. */
const CheckedCount = () => {
  const { selectedIds } = useEpisodeSelection();

  return <output aria-label="Checked episodes">{selectedIds.size}</output>;
};

const openDialog = (
  selectedIds: readonly string[],
  action: (
    prevState: ActionForm.State,
    formData: FormData
  ) => Promise<ActionForm.State> = vi.fn(),
  canChangePublished = true
) => {
  render(
    <AdminLocaleTestProvider locale="en">
      <EpisodeSelectionProvider initialSelectedIds={selectedIds}>
        <CheckedCount />
        <EpisodeFreeWindowsDialog
          action={action}
          canChangePublished={canChangePublished}
          seriesId="SERIES001-ID"
          timeZone="UTC"
        />
      </EpisodeSelectionProvider>
    </AdminLocaleTestProvider>
  );
  fireEvent.click(screen.getByRole("button", { name: "Free reading period" }));
};

const checkedCount = (): string | null =>
  screen.getByRole("status", { hidden: true, name: "Checked episodes" })
    .textContent;

const submitDialog = () => {
  const form = document.querySelector("form");

  if (!form) {
    throw new Error("the dialog holds no form");
  }

  fireEvent.submit(form);
};

const hiddenValue = (name: string): string | undefined =>
  document.querySelector<HTMLInputElement>(
    `input[type="hidden"][name="${name}"]`
  )?.value;

describe("EpisodeFreeWindowsDialog", () => {
  afterEach(() => {
    cleanup();
  });

  it.each([
    ["says", false, 1],
    ["does not say", true, 0],
  ])(
    "%s that a published episode holds the whole save back",
    (_, canChangePublished, notices) => {
      openDialog(["EP1-ID"], vi.fn(), canChangePublished);

      expect(
        screen.queryAllByText(/only a Tenant admin can change a published/u)
      ).toHaveLength(notices);
    }
  );

  // The Action refuses a period without either end, so the browser asks for
  // both before the form is sent.
  it("asks for both ends of the free window", () => {
    openDialog(["EP1-ID"]);

    expect(screen.getByLabelText<HTMLInputElement>(/^Starts/u).required).toBe(
      true
    );
    expect(screen.getByLabelText<HTMLInputElement>(/^Ends/u).required).toBe(
      true
    );
  });

  it("starts on the checked episodes and posts them", () => {
    openDialog(["EP1-ID", "EP2-ID"]);

    expect(
      screen.getByRole("radio", { checked: true, name: "Selected episodes" })
    ).toBeDefined();
    expect(screen.getByText("2 episodes selected on the list.")).toBeDefined();
    expect(hiddenValue("target")).toBe("selected");
    expect(JSON.parse(hiddenValue("episode_ids") ?? "")).toEqual([
      "EP1-ID",
      "EP2-ID",
    ]);
  });

  it("offers the first episodes when nothing is checked, and asks how many", () => {
    openDialog([]);

    expect(
      screen
        .getByRole("radio", { name: "Selected episodes" })
        .getAttribute("aria-disabled")
    ).toBe("true");
    expect(hiddenValue("target")).toBe("first");
    expect(
      screen.getByRole("spinbutton", { name: "Number of episodes" })
    ).toBeDefined();
  });

  it("drops the count once the whole series is chosen", () => {
    openDialog([]);

    fireEvent.click(screen.getByRole("radio", { name: "All episodes" }));

    expect(hiddenValue("target")).toBe("all");
    expect(
      screen.queryByRole("spinbutton", { name: "Number of episodes" })
    ).toBeNull();
  });

  it("clears the list's checks once the save succeeds", async () => {
    const action = vi.fn().mockResolvedValue({ message: "Added.", ok: true });
    openDialog(["EP1-ID", "EP2-ID"], action);

    expect(checkedCount()).toBe("2");
    submitDialog();

    await waitFor(() => {
      expect(checkedCount()).toBe("0");
    });
    expect(action).toHaveBeenCalledOnce();
  });

  it("keeps the list's checks when the save is refused", async () => {
    const action = vi
      .fn()
      .mockResolvedValue({ message: "Could not add.", ok: false });

    openDialog(["EP1-ID", "EP2-ID"], action);

    submitDialog();

    await waitFor(() => {
      expect(screen.getByText("Could not add.")).toBeDefined();
    });
    expect(checkedCount()).toBe("2");
  });
});
