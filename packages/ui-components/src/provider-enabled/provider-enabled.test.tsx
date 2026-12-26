// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import * as Field from "../field";
import * as ProviderEnabled from "./index";

afterEach(() => {
  cleanup();
});

const renderForm = ({
  initialEnabled,
  name,
}: {
  initialEnabled: boolean;
  name?: string;
}) => {
  render(
    <form aria-label="Settings">
      <ProviderEnabled.Root initialEnabled={initialEnabled}>
        <ProviderEnabled.Checkbox name={name}>Enable</ProviderEnabled.Checkbox>
        <Field.Root>
          <ProviderEnabled.RequiredLabel>Domain</ProviderEnabled.RequiredLabel>
          <Field.Content>
            <ProviderEnabled.RequiredInput name="domain" />
          </Field.Content>
        </Field.Root>
      </ProviderEnabled.Root>
    </form>
  );
};

const postedNames = () => [
  ...new FormData(
    screen.getByRole<HTMLFormElement>("form", { name: "Settings" })
  ).keys(),
];

describe("ProviderEnabled", () => {
  it("posts the switch as enabled by default", () => {
    renderForm({ initialEnabled: true });

    expect(postedNames()).toEqual(["enabled", "domain"]);
  });

  it("posts the switch under the name it is given", () => {
    renderForm({ initialEnabled: true, name: "google_enabled" });

    expect(postedNames()).toEqual(["google_enabled", "domain"]);
  });

  it("posts nothing for the switch while the provider is off", () => {
    renderForm({ initialEnabled: false, name: "google_enabled" });

    expect(postedNames()).toEqual(["domain"]);
  });

  it("marks the label and the input required only while the provider is on", () => {
    renderForm({ initialEnabled: false });
    const checkbox = screen.getByRole("checkbox", { name: "Enable" });
    const input = screen.getByRole("textbox", { name: /^Domain/u });

    expect(input).toHaveProperty("required", false);
    expect(screen.queryByText("*")).toBeNull();

    fireEvent.click(checkbox);

    expect(input).toHaveProperty("required", true);
    expect(screen.getByText("*")).toBeTruthy();

    fireEvent.click(checkbox);

    expect(input).toHaveProperty("required", false);
    expect(screen.queryByText("*")).toBeNull();
  });
});
