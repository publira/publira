// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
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

/** Opens a dialog beside a form it is portaled out of, and finds its action. */
const openAction = (props: ComponentProps<typeof ConfirmDialog.Action>) => {
  const onSubmit = vi.fn<(formId: string) => void>();
  render(
    <form
      id="delete-form"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit(event.currentTarget.id);
      }}
    >
      <ConfirmDialog.Root>
        <ConfirmDialog.Trigger>Delete</ConfirmDialog.Trigger>
        <ConfirmDialog.Content>
          <ConfirmDialog.Title>Delete this item?</ConfirmDialog.Title>
          <ConfirmDialog.Action {...props}>Delete it</ConfirmDialog.Action>
        </ConfirmDialog.Content>
      </ConfirmDialog.Root>
    </form>
  );
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));

  return {
    action: screen.getByRole<HTMLButtonElement>("button", {
      name: "Delete it",
    }),
    onSubmit,
  };
};

describe("ConfirmDialog.Action", () => {
  it("submits the form it names", () => {
    const { action, onSubmit } = openAction({ form: "delete-form" });
    expect(action.type).toBe("submit");

    fireEvent.click(action);

    expect(onSubmit).toHaveBeenCalledExactlyOnceWith("delete-form");
  });

  it("submits nothing when it names no form", () => {
    const onClick = vi.fn();
    const { action, onSubmit } = openAction({ onClick });
    expect(action.type).toBe("button");

    fireEvent.click(action);

    expect(onClick).toHaveBeenCalledOnce();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("does nothing while it is disabled, and leaves the dialog open", () => {
    const { action, onSubmit } = openAction({
      disabled: true,
      form: "delete-form",
    });

    fireEvent.click(action);

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog")).toBeDefined();
  });
});
