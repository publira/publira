// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import type * as ActionForm from "@publira/ui-components/action-form";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { EpisodePurchaseAvailabilityForm } from "./episode-purchase-availability-form";

const target = {
  episodeId: "EP001-ID",
  episodePublicId: "EP001",
  seriesPublicId: "SERIES001",
  tenantId: "TENANT001",
};

const translate = bindMessages(sharedCatalog("en"), "en");

vi.mock("#components/client-message", () => ({
  ClientMessage: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => translate(message, values),
  useClientMessages: () => translate,
}));

vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => translate(message, values),
}));

const action = () => Promise.resolve(null);

const renderForm = (
  props: Pick<
    Parameters<typeof EpisodePurchaseAvailabilityForm>[0],
    "initialPurchaseAvailability" | "seriesPurchaseAvailability"
  >
) =>
  render(
    <EpisodePurchaseAvailabilityForm
      action={action}
      target={target}
      {...props}
    />
  );

/** What the form would post under one field name, in document order. */
const posted = (name: string) =>
  [
    ...document.querySelectorAll<HTMLInputElement>(
      `input[type="hidden"][name="${name}"]`
    ),
  ].map((input) => input.value);

/**
 * Whether a control refuses input, whichever way it says so. A native control
 * closed by its `<fieldset>` keeps `disabled` false and matches `:disabled`.
 */
const isClosed = (element: HTMLElement) =>
  element.matches(":disabled") ||
  element.getAttribute("aria-disabled") === "true" ||
  Object.hasOwn(element.dataset, "disabled");

const save = { current: Promise.withResolvers<ActionForm.State>() };

afterEach(() => {
  cleanup();
  // A submission left in flight would hold back the next test's transitions.
  save.current.resolve(null);
  save.current = Promise.withResolvers<ActionForm.State>();
});

describe("EpisodePurchaseAvailabilityForm", () => {
  // An operator should not have to open the series, and then the settings, to
  // learn what following the series means for this episode.
  it("names what the episode follows where it overrides nothing", () => {
    renderForm({
      initialPurchaseAvailability: "",
      seriesPurchaseAvailability: "app",
    });

    expect(posted("purchase_availability")).toEqual([""]);
    expect(screen.getByRole("combobox", { name: "Sold on" }).textContent).toBe(
      "Follow the series (App only)"
    );
  });

  it("opens on where the episode states it is sold", () => {
    renderForm({
      initialPurchaseAvailability: "web",
      seriesPurchaseAvailability: "all",
    });

    expect(posted("purchase_availability")).toEqual(["web"]);
    expect(screen.getByRole("combobox", { name: "Sold on" }).textContent).toBe(
      "Web only"
    );
  });

  // A read that failed must not put a guessed value in its place.
  it("says only that it follows the series when that could not be read", () => {
    renderForm({ initialPurchaseAvailability: "" });

    expect(screen.getByRole("combobox", { name: "Sold on" }).textContent).toBe(
      "Follow the series"
    );
  });

  // The Action carries what the form held when it was submitted, so a change
  // made while it is in flight would sit under the success message unsaved.
  it("closes the field while the save is in flight", async () => {
    render(
      <EpisodePurchaseAvailabilityForm
        action={() => save.current.promise}
        initialPurchaseAvailability="web"
        seriesPurchaseAvailability="all"
        target={target}
      />
    );
    const field = screen.getByRole("combobox", { name: "Sold on" });

    expect(isClosed(field)).toBe(false);

    fireEvent.click(
      screen.getByRole("button", { name: "Update where it is sold" })
    );

    await waitFor(() => {
      expect(isClosed(field)).toBe(true);
    });

    save.current.resolve(null);
    await waitFor(() => {
      expect(isClosed(field)).toBe(false);
    });
  });
});
