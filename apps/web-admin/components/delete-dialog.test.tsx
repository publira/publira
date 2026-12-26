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

import * as DeleteDialog from "./delete-dialog";

interface RefusalState extends ActionForm.Result {
  reference?: "credits" | "series";
}

const action =
  vi.fn<
    (
      prevState: RefusalState | null,
      formData: FormData
    ) => Promise<RefusalState | null>
  >();

const scrollIntoView = vi.fn<Element["scrollIntoView"]>();

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const renderDialog = () => {
  render(
    <AdminLocaleTestProvider locale="en">
      <h2
        id="credits"
        ref={(heading) => {
          if (heading) {
            heading.scrollIntoView = scrollIntoView;
          }
        }}
      >
        Credits
      </h2>
      <DeleteDialog.Root isConfirmed={(typed) => typed === "Harbor Press"}>
        <DeleteDialog.Trigger>Delete this label</DeleteDialog.Trigger>
        <DeleteDialog.Form action={action}>
          {({ state }) => (
            <>
              <input name="label_id" type="hidden" value="label-1" />
              <DeleteDialog.Header>
                <DeleteDialog.Title>Delete “Harbor Press”?</DeleteDialog.Title>
                <DeleteDialog.Description>
                  This cannot be undone.
                </DeleteDialog.Description>
              </DeleteDialog.Header>
              <DeleteDialog.Confirmation name="name_confirmation">
                Name
              </DeleteDialog.Confirmation>
              <DeleteDialog.Refusal>
                {state?.reference === "series" ? (
                  <DeleteDialog.ReferenceLink href="/series">
                    View its series
                  </DeleteDialog.ReferenceLink>
                ) : null}
                {state?.reference === "credits" ? (
                  <DeleteDialog.SectionLink sectionId="credits">
                    View credits
                  </DeleteDialog.SectionLink>
                ) : null}
              </DeleteDialog.Refusal>
              <DeleteDialog.Footer>
                <DeleteDialog.Submit>Delete label</DeleteDialog.Submit>
              </DeleteDialog.Footer>
            </>
          )}
        </DeleteDialog.Form>
      </DeleteDialog.Root>
    </AdminLocaleTestProvider>
  );
};

const open = () =>
  fireEvent.click(screen.getByRole("button", { name: "Delete this label" }));

const nameField = () => screen.getByRole<HTMLInputElement>("textbox");

const type = (value: string) =>
  fireEvent.change(nameField(), { target: { value } });

const submit = () => screen.getByRole("button", { name: "Delete label" });

describe("DeleteDialog", () => {
  it("submits only once the name is typed", async () => {
    action.mockResolvedValueOnce(null);
    renderDialog();
    open();

    expect(submit()).toHaveProperty("disabled", true);
    type("Harbor");
    expect(submit()).toHaveProperty("disabled", true);
    type("Harbor Press");
    expect(submit()).toHaveProperty("disabled", false);

    fireEvent.click(submit());
    await waitFor(() => expect(action).toHaveBeenCalledOnce());

    const formData = action.mock.calls[0]?.[1];
    expect(formData?.get("label_id")).toBe("label-1");
    expect(formData?.get("name_confirmation")).toBe("Harbor Press");
  });

  it("keeps a refusal and its link in the dialog, and starts over when opened again", async () => {
    action.mockResolvedValueOnce({
      message: "A series is filed under it.",
      ok: false,
      reference: "series",
    });
    renderDialog();
    open();
    type("Harbor Press");
    fireEvent.click(submit());

    const link = await screen.findByRole("link", { name: "View its series" });
    expect(link.getAttribute("href")).toBe("/series");
    expect(screen.getByRole("status").textContent).toContain(
      "A series is filed under it. View its series"
    );

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    open();

    expect(nameField().value).toBe("");
    expect(screen.queryByText(/A series is filed under it/u)).toBeNull();
    expect(submit()).toHaveProperty("disabled", true);
  });

  it("closes for a section of the screen and scrolls to it, leaving focus off the trigger", async () => {
    action.mockResolvedValueOnce({
      message: "A series credits them.",
      ok: false,
      reference: "credits",
    });
    renderDialog();
    open();
    type("Harbor Press");
    fireEvent.click(submit());
    fireEvent.click(await screen.findByRole("link", { name: "View credits" }));

    await waitFor(() =>
      expect(scrollIntoView).toHaveBeenCalledWith({ block: "start" })
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).not.toBe(
      screen.getByRole("button", { name: "Delete this label" })
    );
  });
});
