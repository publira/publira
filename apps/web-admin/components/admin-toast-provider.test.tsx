// @vitest-environment jsdom

import * as Toast from "@publira/ui-components/toast";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { AdminLocaleTestProvider } from "#components/admin-locale-test-provider";

import { AdminToastProvider } from "./admin-toast-provider";

const RaiseButton = () => {
  const { add } = Toast.useManager();

  return (
    <button onClick={() => add({ title: "Saved" })} type="button">
      Save
    </button>
  );
};

afterEach(cleanup);

describe("AdminToastProvider", () => {
  it.each([
    ["en", "Action results"],
    ["ja", "操作結果"],
  ] as const)(
    "names the toast region with the console's label in %s",
    async (locale, label) => {
      render(
        <AdminLocaleTestProvider locale={locale}>
          <AdminToastProvider>
            <RaiseButton />
          </AdminToastProvider>
        </AdminLocaleTestProvider>
      );

      fireEvent.click(screen.getByRole("button", { name: "Save" }));

      const region = await screen.findByRole("region", { name: label });
      expect(region.textContent).toContain("Saved");
    }
  );

  it("names each toast's close control with the console's label", async () => {
    render(
      <AdminLocaleTestProvider locale="en">
        <AdminToastProvider>
          <RaiseButton />
        </AdminToastProvider>
      </AdminLocaleTestProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    // Base UI hides the close control until the stack is expanded.
    fireEvent.mouseEnter(
      await screen.findByRole("region", { name: "Action results" })
    );

    expect(await screen.findByRole("button", { name: "Close" })).toBeInstanceOf(
      HTMLButtonElement
    );
  });
});
