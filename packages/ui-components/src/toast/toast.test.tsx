// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import * as Toast from ".";

const RaiseButton = () => {
  const { add } = Toast.useManager();

  return (
    <button onClick={() => add({ title: "Saved" })} type="button">
      Save
    </button>
  );
};

afterEach(cleanup);

describe("Toast", () => {
  it("names the region the toasts are announced in with the label the stack was given", async () => {
    render(
      <Toast.Provider>
        <RaiseButton />
        <Toast.Stack aria-label="Action results">
          <Toast.Close aria-label="Close" />
        </Toast.Stack>
      </Toast.Provider>
    );

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const region = await screen.findByRole("region", {
      name: "Action results",
    });

    expect(region.textContent).toContain("Saved");
    expect(screen.queryByRole("region", { name: "Notifications" })).toBeNull();
  });

  it("draws the close control written in the stack in every toast, named by its label once the stack is expanded, and closes the toast with it", async () => {
    render(
      <Toast.Provider>
        <RaiseButton />
        <Toast.Stack aria-label="Action results">
          <Toast.Close aria-label="Close" />
        </Toast.Stack>
      </Toast.Provider>
    );

    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    // Base UI hides the close control from assistive technology until the
    // stack is expanded, which a pointer over it or focus inside it does.
    fireEvent.mouseEnter(
      await screen.findByRole("region", { name: "Action results" })
    );

    const close = await screen.findByRole("button", { name: "Close" });
    expect(close.textContent).toBe("");
    expect(close.querySelector("svg")).not.toBeNull();
    expect(screen.getByText("Saved")).toBeTruthy();

    fireEvent.click(close);

    await waitFor(() => {
      expect(screen.queryByText("Saved")).toBeNull();
    });
  });
});
