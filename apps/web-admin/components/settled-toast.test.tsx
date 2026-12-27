// @vitest-environment jsdom

import * as ActionForm from "@publira/ui-components/action-form";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminLocaleTestProvider } from "#components/admin-locale-test-provider";

import { AdminToastProvider } from "./admin-toast-provider";
import { SettledToast } from "./settled-toast";

afterEach(cleanup);

const submitForm = (state: ActionForm.Result, onSucceeded?: () => void) => {
  render(
    <AdminLocaleTestProvider locale="en">
      <AdminToastProvider>
        <ActionForm.Root
          action={() => Promise.resolve(state)}
          showSuccess={false}
        >
          <SettledToast onSucceeded={onSucceeded} />
          <ActionForm.Submit>Save</ActionForm.Submit>
        </ActionForm.Root>
      </AdminToastProvider>
    </AdminLocaleTestProvider>
  );
  fireEvent.click(screen.getByRole("button", { name: "Save" }));
};

const toastRegion = () =>
  screen.findByRole("region", { name: "Action results" });

describe("SettledToast", () => {
  it("raises the success and then runs what follows it", async () => {
    const onSucceeded = vi.fn();
    submitForm({ message: "Saved.", ok: true }, onSucceeded);

    const region = await toastRegion();

    await waitFor(() => {
      expect(region.textContent).toContain("Saved.");
    });
    expect(onSucceeded).toHaveBeenCalledOnce();
  });

  it("raises the success of a form with nothing to follow it", async () => {
    submitForm({ message: "Saved.", ok: true });

    const region = await toastRegion();

    await waitFor(() => {
      expect(region.textContent).toContain("Saved.");
    });
  });

  it("raises nothing for a success with no message, and still runs what follows it", async () => {
    const onSucceeded = vi.fn();
    submitForm({ message: "", ok: true }, onSucceeded);

    await waitFor(() => {
      expect(onSucceeded).toHaveBeenCalledOnce();
    });
    expect(screen.queryByRole("button", { name: "Close" })).toBeNull();
  });

  it("leaves a refusal to the form", async () => {
    const onSucceeded = vi.fn();
    submitForm({ message: "Could not save.", ok: false }, onSucceeded);

    await screen.findByText("Could not save.");

    const region = await toastRegion();
    expect(region.textContent).not.toContain("Could not save.");
    expect(onSucceeded).not.toHaveBeenCalled();
  });
});
