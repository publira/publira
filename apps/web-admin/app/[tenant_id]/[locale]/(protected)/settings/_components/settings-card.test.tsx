// @vitest-environment jsdom

import type * as ActionForm from "@publira/ui-components/action-form";
import * as Field from "@publira/ui-components/field";
import { Input } from "@publira/ui-components/input";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { AdminPageTestProvider } from "#components/admin-page-test-provider";

import * as SettingsCard from "./settings-card";

const LOAD_ERROR = "Could not load the time zone.";
const LOAD_ERROR_HINT = "Reload the page before you save.";

const ADMIN_ONLY =
  "Only a tenant administrator can change this setting. You have read-only access.";

const save = { current: Promise.withResolvers<ActionForm.State>() };

const renderCard = (
  props: Pick<
    Parameters<typeof SettingsCard.Root>[0],
    "canEdit" | "disabled" | "loadErrorMessage"
  >
) =>
  render(
    <SettingsCard.Root {...props}>
      <SettingsCard.Form action={() => save.current.promise}>
        <SettingsCard.Fieldset>
          <Field.Root>
            <Field.Label>Time zone</Field.Label>
            <Input name="timezone" />
          </Field.Root>
        </SettingsCard.Fieldset>
        <SettingsCard.Notices>{LOAD_ERROR_HINT}</SettingsCard.Notices>
        <SettingsCard.Actions>
          <SettingsCard.Submit>
            <SettingsCard.SubmitLabel>Save</SettingsCard.SubmitLabel>
          </SettingsCard.Submit>
        </SettingsCard.Actions>
      </SettingsCard.Form>
    </SettingsCard.Root>,
    { wrapper: AdminPageTestProvider }
  );

/** Whether the field and the save button are closed, in that order. */
const closed = () =>
  [
    screen.getByRole("textbox", { name: "Time zone" }),
    screen.getByRole("button"),
  ].map((control) => control.matches(":disabled"));

afterEach(() => {
  cleanup();
  // A submission left in flight would hold back the next test's transitions.
  save.current.resolve(null);
  save.current = Promise.withResolvers<ActionForm.State>();
});

describe("SettingsCard", () => {
  it("is open to a tenant administrator, with nothing to explain", () => {
    renderCard({ canEdit: true });

    expect(closed()).toStrictEqual([false, false]);
    expect(screen.queryByText(ADMIN_ONLY)).toBeNull();
    expect(screen.queryByText(LOAD_ERROR_HINT)).toBeNull();
  });

  it("is closed to anyone else, and says who can change it", () => {
    renderCard({ canEdit: false });

    expect(closed()).toStrictEqual([true, true]);
    expect(screen.getByText(ADMIN_ONLY)).toBeDefined();
    expect(screen.queryByText(LOAD_ERROR_HINT)).toBeNull();
  });

  it("is closed after a failed read, and says what failed and what to do", () => {
    renderCard({ canEdit: true, loadErrorMessage: LOAD_ERROR });

    expect(closed()).toStrictEqual([true, true]);
    expect(screen.getByText(LOAD_ERROR)).toBeDefined();
    expect(screen.getByText(LOAD_ERROR_HINT)).toBeDefined();
    expect(screen.queryByText(ADMIN_ONLY)).toBeNull();
  });

  it("is closed for a reason of the card's own", () => {
    renderCard({ canEdit: true, disabled: true });

    expect(closed()).toStrictEqual([true, true]);
  });

  it("closes and says it is saving while the save is in flight", async () => {
    renderCard({ canEdit: true });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(closed()).toStrictEqual([true, true]);
    });
    expect(screen.getByRole("button", { name: "Saving…" })).toBeDefined();

    save.current.resolve({ message: "Saved.", ok: true });

    expect(await screen.findByText("Saved.")).toBeDefined();
    expect(closed()).toStrictEqual([false, false]);
  });
});
