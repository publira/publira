// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PlatformHelpLinksForm } from "./platform-help-links-form";

vi.mock("#components/message", () => ({
  Message: ({ message }: { message: string }) => message,
}));

vi.mock("#components/client-message", () => ({
  ClientMessage: ({ message }: { message: string }) => message,
}));

vi.mock("../_lib/actions", () => ({
  updatePlatformHelpLinkPolicyAction: vi.fn(),
}));

afterEach(() => {
  cleanup();
});

const saveButton = () =>
  screen.getByRole<HTMLButtonElement>("button", {
    name: "platform.settings.help_links_save",
  });

const mode = (name: string) => screen.getByRole("radio", { name });

describe("PlatformHelpLinksForm", () => {
  it("shows the saved policy and lets it change", () => {
    render(
      <PlatformHelpLinksForm
        initialHelpLinkPolicy={{
          customBaseUrl: "https://docs.example.com",
          mode: "custom",
        }}
      />
    );

    expect(mode("platform.help_links.custom_label").ariaChecked).toBe("true");
    expect(
      screen.getByRole<HTMLInputElement>("textbox", {
        name: /platform\.help_links\.custom_base_url_label/u,
      }).value
    ).toBe("https://docs.example.com");
    expect(saveButton().disabled).toBe(false);
  });

  it("disables saving and says why when the policy could not be read", () => {
    render(<PlatformHelpLinksForm />);

    expect(mode("platform.help_links.official_label").ariaDisabled).toBe(
      "true"
    );
    expect(saveButton().disabled).toBe(true);
    expect(
      screen.getByText(/platform\.settings\.help_links_load_failed/u)
    ).toBeDefined();
  });

  it("names the failed settings read when that is why", () => {
    render(
      <PlatformHelpLinksForm loadErrorMessage="Could not load platform settings." />
    );

    expect(saveButton().disabled).toBe(true);
    expect(
      screen.getByText(/Could not load platform settings\./u)
    ).toBeDefined();
    expect(
      screen.queryByText(/platform\.settings\.help_links_load_failed/u)
    ).toBeNull();
  });
});
