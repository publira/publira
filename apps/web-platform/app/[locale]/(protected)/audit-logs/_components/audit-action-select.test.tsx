// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { MessageProps } from "#components/message";
import { getAuditActionOptions } from "#lib/audit-log-labels";

import { AuditActionSelect } from "./audit-action-select";

vi.mock("#lib/locale", () => ({
  getLocale: () => Promise.resolve("en"),
}));

vi.mock("#components/message", () => ({
  Message: ({ message }: MessageProps) => message,
}));

afterEach(() => {
  cleanup();
});

const renderInForm = async (defaultValue: string) => {
  const { container } = render(
    <form>{await AuditActionSelect({ defaultValue })}</form>
  );

  const form = container.querySelector("form");

  return form ? new FormData(form).get("action") : null;
};

const openOptionLabels = async () => {
  fireEvent.click(screen.getByRole("combobox"));

  return within(await screen.findByRole("listbox"))
    .getAllByRole("option")
    .map((option) => option.textContent);
};

describe("AuditActionSelect", () => {
  it("is named by what it filters, whatever is chosen", async () => {
    await renderInForm("");

    expect(screen.getByRole("combobox", { name: "Action" })).toBeDefined();
  });

  it("submits the applied action under the label that names it", async () => {
    const [option] = await getAuditActionOptions("en");

    if (!option) {
      throw new Error("the filter offers no action");
    }

    expect(await renderInForm(option.value)).toBe(option.value);
    expect(screen.getByRole("combobox").textContent).toBe(option.label);
  });

  it("submits an applied action it has no option for and shows it as recorded", async () => {
    const options = await getAuditActionOptions("en");

    expect(await renderInForm("platform_newer_setting_updated")).toBe(
      "platform_newer_setting_updated"
    );
    expect(screen.getByRole("combobox").textContent).toBe(
      "platform_newer_setting_updated"
    );
    expect(await openOptionLabels()).toEqual(options.map(({ label }) => label));
  });

  it("submits no action and shows the placeholder when none is applied", async () => {
    expect(await renderInForm("")).toBe("");
    expect(screen.getByRole("combobox").textContent).toBe(
      "platform.audit.all_events"
    );
  });
});
