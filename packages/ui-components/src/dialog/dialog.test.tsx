// @vitest-environment jsdom

import { Drawer as BaseDrawer } from "@base-ui/react/drawer";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import * as Dialog from ".";

afterEach(cleanup);

const renderDialog = (props?: { disablePointerDismissal?: boolean }) => {
  // The console and the storefront layouts wrap every screen in the drawer
  // their navigation opens in, whether or not it is open.
  render(
    <BaseDrawer.Root>
      <Dialog.Root {...props}>
        <Dialog.Trigger>Edit</Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Backdrop className="z-50" data-testid="backdrop" />
          <Dialog.Viewport>
            <Dialog.Popup>
              <Dialog.Title>Edit the reason</Dialog.Title>
              <Dialog.Close>Cancel</Dialog.Close>
            </Dialog.Popup>
          </Dialog.Viewport>
        </Dialog.Portal>
      </Dialog.Root>
    </BaseDrawer.Root>
  );

  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
};

const pressBackdrop = () => {
  const backdrop = screen.getByTestId("backdrop");
  fireEvent.pointerDown(backdrop);
  fireEvent.mouseDown(backdrop);
  fireEvent.click(backdrop);
};

describe("Dialog", () => {
  it("draws a fading backdrop inside a layout's drawer, and takes it away with the dialog", () => {
    renderDialog();

    const backdrop = screen.getByTestId("backdrop");
    expect(backdrop.dataset.open).toBe("");
    expect(backdrop.className).toContain("transition-opacity");
    expect(backdrop.className).toContain("data-[starting-style]:opacity-0");
    expect(backdrop.className).toContain("data-[ending-style]:opacity-0");
    expect(backdrop.className).toContain("z-50");
    expect(backdrop.className).not.toContain("z-40");

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByTestId("backdrop")).toBeNull();
  });

  it("stays open when the backdrop is pressed, and closes on Escape", () => {
    renderDialog();

    pressBackdrop();
    expect(
      screen.getByRole("dialog", { name: "Edit the reason" })
    ).toBeDefined();

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closes when the backdrop is pressed once pointer dismissal is allowed", () => {
    renderDialog({ disablePointerDismissal: false });

    pressBackdrop();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
