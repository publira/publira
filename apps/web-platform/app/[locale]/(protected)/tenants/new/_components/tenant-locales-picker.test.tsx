// @vitest-environment jsdom

import { getLocaleLabel } from "@publira/i18n";
import type { Locale } from "@publira/i18n";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { Suspense } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { PlatformCatalogProvider } from "#components/platform-messages-context";
import { loadPlatformClientMessages } from "#lib/messages";

import { TenantLocalesPicker } from "./tenant-locales-picker";

const messages = loadPlatformClientMessages("en");

afterEach(() => {
  cleanup();
});

const renderPicker = async (initialDefaultLocale?: Locale) => {
  let form: HTMLFormElement | undefined;
  await act(async () => {
    render(
      <Suspense fallback={null}>
        <PlatformCatalogProvider locale="en-US" messages={messages}>
          <form
            aria-label="Create tenant"
            ref={(element) => {
              form = element ?? undefined;
            }}
          >
            <TenantLocalesPicker initialDefaultLocale={initialDefaultLocale} />
          </form>
        </PlatformCatalogProvider>
      </Suspense>
    );
    await messages;
  });

  if (!form) {
    throw new Error("The picker did not render.");
  }

  return form;
};

/** A language's box, found by the autonym it is labelled with. */
const languageBox = (code: Locale) =>
  screen.getByRole<HTMLElement>("checkbox", { name: getLocaleLabel(code) });

const isChecked = (code: Locale) =>
  languageBox(code).getAttribute("aria-checked") === "true";

const isDisabled = (code: Locale) =>
  languageBox(code).dataset.disabled !== undefined;

const chooseDefault = async (code: Locale) => {
  const trigger = screen.getByRole("combobox", { name: /^Default language/u });

  fireEvent.click(trigger);
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  fireEvent.keyDown(
    await screen.findByRole("option", { name: getLocaleLabel(code) }),
    { key: "Enter" }
  );

  await waitFor(() => {
    expect(isDisabled(code)).toBe(true);
  });
};

const offeredLocales = (form: HTMLFormElement) =>
  new FormData(form).getAll("tenant_supported_locales").toSorted();

describe("TenantLocalesPicker", () => {
  it("offers the default language alone, and keeps it ticked", async () => {
    const form = await renderPicker("ja");

    expect(
      screen.getByRole("combobox", { name: /^Default language/u }).textContent
    ).toContain(getLocaleLabel("ja"));
    expect(isChecked("ja")).toBe(true);
    expect(isDisabled("ja")).toBe(true);
    expect(isChecked("en")).toBe(false);
    expect(offeredLocales(form)).toEqual(["ja"]);
  });

  it("offers the new default alone once the default is changed", async () => {
    const form = await renderPicker("ja");

    await chooseDefault("en");

    expect(isChecked("en")).toBe(true);
    expect(isChecked("ja")).toBe(false);
    expect(isDisabled("ja")).toBe(false);
    expect(new FormData(form).get("tenant_default_locale")).toBe("en");
    expect(offeredLocales(form)).toEqual(["en"]);
  });

  it("keeps a language the operator ticked when the default is changed", async () => {
    const form = await renderPicker("ja");

    fireEvent.click(languageBox("ko"));
    await chooseDefault("en");

    expect(isChecked("ko")).toBe(true);
    expect(isChecked("ja")).toBe(false);
    expect(offeredLocales(form)).toEqual(["en", "ko"]);
  });

  it("keeps a ticked language that was the default for a while", async () => {
    const form = await renderPicker("ja");

    fireEvent.click(languageBox("ko"));
    await chooseDefault("ko");
    await chooseDefault("en");

    expect(offeredLocales(form)).toEqual(["en", "ko"]);
  });

  it("names no default and offers nothing until one is chosen", async () => {
    const form = await renderPicker();

    expect(new FormData(form).get("tenant_default_locale")).toBe("");
    expect(offeredLocales(form)).toEqual([]);

    await chooseDefault("en");

    expect(offeredLocales(form)).toEqual(["en"]);
  });
});
