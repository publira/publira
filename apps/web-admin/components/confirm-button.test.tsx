// @vitest-environment jsdom

import * as ActionForm from "@publira/ui-components/action-form";
import { Input } from "@publira/ui-components/input";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminPageTestProvider } from "#components/admin-page-test-provider";

import * as ConfirmButton from "./confirm-button";

const action =
  vi.fn<
    (
      prevState: ActionForm.State,
      formData: FormData
    ) => Promise<ActionForm.State>
  >();

const answer = { current: Promise.withResolvers<ActionForm.State>() };

afterEach(() => {
  cleanup();
  // A submission left in flight would hold back the next test's transitions.
  answer.current.resolve(null);
  answer.current = Promise.withResolvers<ActionForm.State>();
  action.mockReset();
});

const Dialog = () => (
  <>
    <ConfirmButton.Trigger>
      <ActionForm.Idle>Delete</ActionForm.Idle>
      <ActionForm.Pending>Deleting…</ActionForm.Pending>
    </ConfirmButton.Trigger>
    <ConfirmButton.Content>
      <ConfirmButton.Header>
        <ConfirmButton.Title>Delete this genre?</ConfirmButton.Title>
        <ConfirmButton.Description>
          This cannot be undone.
        </ConfirmButton.Description>
      </ConfirmButton.Header>
      <Input
        aria-label="Reason"
        defaultValue="duplicate"
        form="genre"
        name="reason"
      />
      <ConfirmButton.Footer>
        <ConfirmButton.Action name="intent" value="delete">
          Delete genre
        </ConfirmButton.Action>
      </ConfirmButton.Footer>
    </ConfirmButton.Content>
  </>
);

const renderButton = () =>
  render(
    <ConfirmButton.Root action={action} id="genre">
      <input name="genre_id" type="hidden" value="GENRE001" />
      <Dialog />
    </ConfirmButton.Root>,
    { wrapper: AdminPageTestProvider }
  );

const trigger = () => screen.getByRole("button", { name: "Delete" });

const confirm = async () => {
  fireEvent.click(trigger());
  fireEvent.click(await screen.findByRole("button", { name: "Delete genre" }));
  await waitFor(() => {
    expect(action).toHaveBeenCalledOnce();
  });
};

describe("ConfirmButton", () => {
  it("sends nothing before it is confirmed", async () => {
    renderButton();
    fireEvent.click(trigger());

    expect(
      await screen.findByRole("alertdialog", { name: "Delete this genre?" })
    ).toBeDefined();
    expect(action).not.toHaveBeenCalled();
  });

  it("sends nothing when it is canceled", async () => {
    renderButton();
    fireEvent.click(trigger());
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).toBeNull();
    });
    expect(action).not.toHaveBeenCalled();
  });

  it("submits its fields, the dialog's, and the confirming button's own pair", async () => {
    action.mockResolvedValue({ message: "Genre deleted.", ok: true });
    renderButton();
    await confirm();

    const formData = action.mock.calls[0]?.[1];
    expect([...(formData ?? [])]).toEqual([
      ["genre_id", "GENRE001"],
      ["reason", "duplicate"],
      ["intent", "delete"],
    ]);
  });

  it("raises a success as a toast and leaves none under the button", async () => {
    action.mockResolvedValue({ message: "Genre deleted.", ok: true });
    const { container } = renderButton();
    await confirm();

    const region = await screen.findByRole("region", {
      name: "Action results",
    });

    await waitFor(() => {
      expect(region.textContent).toContain("Genre deleted.");
    });
    expect(container.querySelector("form")?.textContent).not.toContain(
      "Genre deleted."
    );
  });

  it("shows a refusal under the button", async () => {
    action.mockResolvedValue({ message: "A series carries it.", ok: false });
    const { container } = renderButton();
    await confirm();

    await waitFor(() => {
      expect(container.querySelector("form")?.textContent).toContain(
        "A series carries it."
      );
    });
  });

  it("cannot be opened or confirmed again while it is submitting", async () => {
    action.mockReturnValue(answer.current.promise);
    renderButton();
    await confirm();

    const pending = await screen.findByRole("button", { name: "Deleting…" });
    expect(pending.matches(":disabled")).toBe(true);

    await act(() => {
      answer.current.resolve({ message: "A series carries it.", ok: false });
    });
    const settled = await screen.findByRole("button", { name: "Delete" });
    expect(settled.matches(":disabled")).toBe(false);
  });

  it("submits a form the caller already has", async () => {
    action.mockResolvedValue(null);
    render(
      <ActionForm.Root action={action} id="genre">
        <input name="genre_id" type="hidden" value="GENRE001" />
        <ConfirmButton.Dialog form="genre">
          <Dialog />
        </ConfirmButton.Dialog>
      </ActionForm.Root>,
      { wrapper: AdminPageTestProvider }
    );
    await confirm();

    const formData = action.mock.calls[0]?.[1];
    expect(formData?.get("genre_id")).toBe("GENRE001");
    expect(formData?.get("intent")).toBe("delete");
  });
});
