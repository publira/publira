// @vitest-environment jsdom

import * as ActionForm from "@publira/ui-components/action-form";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { HelpLinkFields } from "./help-link-fields";

vi.mock("#components/client-message", () => ({
  ClientMessage: ({ message }: { message: string }) => message,
}));

afterEach(() => {
  cleanup();
});

const renderFields = (
  props: Parameters<typeof HelpLinkFields>[0]
): HTMLFormElement => {
  const { container } = render(
    <ActionForm.Root action={vi.fn()}>
      <HelpLinkFields {...props} />
    </ActionForm.Root>
  );

  const form = container.querySelector("form");

  if (!form) {
    throw new Error("The form did not render.");
  }

  return form;
};

const mode = (name: string) => screen.getByRole("radio", { name });

const baseInput = () =>
  screen.queryByRole<HTMLInputElement>("textbox", {
    name: /platform\.help_links\.custom_base_url_label/u,
  });

describe("HelpLinkFields", () => {
  it("posts the saved mode, and no base outside Custom URL", () => {
    const form = renderFields({
      disabled: false,
      initialPolicy: { customBaseUrl: "", mode: "disabled" },
    });

    expect(mode("platform.help_links.disabled_label").ariaChecked).toBe("true");
    expect(baseInput()).toBeNull();
    expect(new FormData(form).get("help_link_mode")).toBe("disabled");
    expect(new FormData(form).has("help_link_custom_base_url")).toBe(false);
  });

  it("asks for the base once Custom URL is chosen, and keeps it across a switch", () => {
    const form = renderFields({
      disabled: false,
      initialPolicy: { customBaseUrl: "", mode: "official" },
    });

    fireEvent.click(mode("platform.help_links.custom_label"));

    const input = baseInput();

    expect(input?.required).toBe(true);
    expect(
      screen.getByText("platform.help_links.custom_base_url_help")
    ).toBeDefined();

    if (input) {
      fireEvent.change(input, { target: { value: "/help" } });
    }

    fireEvent.click(mode("platform.help_links.official_label"));
    expect(baseInput()).toBeNull();

    fireEvent.click(mode("platform.help_links.custom_label"));
    expect(baseInput()?.value).toBe("/help");
    expect(new FormData(form).get("help_link_mode")).toBe("custom");
    expect(new FormData(form).get("help_link_custom_base_url")).toBe("/help");
  });

  it("posts nothing while disabled", () => {
    const form = renderFields({
      disabled: true,
      initialPolicy: { customBaseUrl: "/help", mode: "custom" },
    });

    expect(baseInput()?.disabled).toBe(true);
    expect([...new FormData(form).keys()]).toEqual([]);
  });
});
