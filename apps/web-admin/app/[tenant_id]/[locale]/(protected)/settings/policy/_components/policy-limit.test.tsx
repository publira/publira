// @vitest-environment jsdom

import * as ActionForm from "@publira/ui-components/action-form";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminPageTestProvider } from "#components/admin-page-test-provider";

import * as PolicyLimit from "./policy-limit";

const REFUSAL = "Enter a number the platform allows.";

const refuse = (): Promise<ActionForm.State> =>
  Promise.resolve({
    fieldErrors: { comment_post_per_day: REFUSAL },
    message: "Check the limits.",
    ok: false,
  });

const renderLimit = ({
  initialUseDefault,
  onUseDefaultChange,
}: {
  initialUseDefault: boolean;
  onUseDefaultChange?: (useDefault: boolean) => void;
}) =>
  render(
    <ActionForm.Root action={refuse}>
      <PolicyLimit.Root
        initialUseDefault={initialUseDefault}
        onUseDefaultChange={onUseDefaultChange}
      >
        <PolicyLimit.Heading>Posting comments</PolicyLimit.Heading>
        <PolicyLimit.Values>
          <PolicyLimit.Value defaultValue={5} name="comment_post_per_minute">
            Per minute
          </PolicyLimit.Value>
          <PolicyLimit.Value defaultValue={200} name="comment_post_per_day">
            Per day
          </PolicyLimit.Value>
        </PolicyLimit.Values>
      </PolicyLimit.Root>
      <ActionForm.Submit>Save</ActionForm.Submit>
    </ActionForm.Root>,
    { wrapper: AdminPageTestProvider }
  );

const value = (name: string) =>
  screen.getByRole<HTMLInputElement>("spinbutton", { name });

/** What the form would submit, which leaves out a disabled control. */
const submitted = () =>
  Object.fromEntries(
    new FormData(
      screen.getByRole<HTMLButtonElement>("button", { name: "Save" }).form ??
        undefined
    )
  );

const pressUseDefault = () => {
  fireEvent.click(
    screen.getByRole("checkbox", { name: "Use the platform default" })
  );
};

afterEach(() => {
  cleanup();
});

describe("PolicyLimit", () => {
  it("submits nothing while the limit follows the platform", () => {
    renderLimit({ initialUseDefault: true });

    expect(
      screen.getByRole("group", { name: "Posting comments" })
    ).toBeDefined();
    expect(value("Per minute").matches(":disabled")).toBe(true);
    expect(submitted()).toStrictEqual({});
  });

  it("submits each number under its own name once the box is cleared", () => {
    const onUseDefaultChange = vi.fn();

    renderLimit({ onUseDefaultChange, initialUseDefault: true });
    pressUseDefault();
    fireEvent.change(value("Per day"), { target: { value: "50" } });

    expect(onUseDefaultChange).toHaveBeenCalledExactlyOnceWith(false);
    expect(submitted()).toStrictEqual({
      comment_post_per_day: "50",
      comment_post_per_minute: "5",
    });
  });

  it("shows a refusal beside the number it names", async () => {
    renderLimit({ initialUseDefault: false });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText(REFUSAL)).toBeDefined();
    expect(value("Per day").getAttribute("aria-invalid")).toBe("true");
    expect(value("Per minute").getAttribute("aria-invalid")).toBeNull();
  });
});
