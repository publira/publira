// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import * as ConfirmDialog from ".";

afterEach(cleanup);

const Controlled = ({
  onAction,
  onOpenChange,
}: {
  onAction: () => void;
  onOpenChange: (open: boolean) => void;
}) => {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button onClick={() => setOpen(true)} type="button">
        Delete
      </button>
      <ConfirmDialog.Root
        onOpenChange={(nextOpen) => {
          onOpenChange(nextOpen);
          setOpen(nextOpen);
        }}
        open={open}
      >
        <ConfirmDialog.Content className="max-w-sm" id="delete-item">
          <ConfirmDialog.Header>
            <ConfirmDialog.Title className="text-xl">
              Delete this item?
            </ConfirmDialog.Title>
            <ConfirmDialog.Description data-testid="description">
              This cannot be undone.
            </ConfirmDialog.Description>
          </ConfirmDialog.Header>
          <ConfirmDialog.Footer>
            <ConfirmDialog.Cancel className="w-20">Cancel</ConfirmDialog.Cancel>
            <ConfirmDialog.Action onClick={onAction}>
              Delete it
            </ConfirmDialog.Action>
          </ConfirmDialog.Footer>
        </ConfirmDialog.Content>
      </ConfirmDialog.Root>
    </>
  );
};

describe("ConfirmDialog", () => {
  it("is opened and closed by the state its caller holds", () => {
    const onAction = vi.fn<() => void>();
    const onOpenChange = vi.fn<(open: boolean) => void>();
    render(<Controlled onAction={onAction} onOpenChange={onOpenChange} />);
    expect(screen.queryByRole("alertdialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(
      screen.getByRole("alertdialog", { name: "Delete this item?" })
    ).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
    expect(onAction).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete it" }));
    expect(onAction).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("passes each part's props to the element it renders", () => {
    render(<Controlled onAction={vi.fn()} onOpenChange={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    const popup = screen.getByRole("alertdialog");
    expect(popup.id).toBe("delete-item");
    expect(popup.className).toContain("max-w-sm");

    const title = screen.getByRole("heading", { name: "Delete this item?" });
    expect(title.className).toContain("text-xl");
    expect(title.className).not.toContain("text-lg");
    expect(screen.getByTestId("description").textContent).toBe(
      "This cannot be undone."
    );
    expect(screen.getByRole("button", { name: "Cancel" }).className).toContain(
      "w-20"
    );
  });
});
