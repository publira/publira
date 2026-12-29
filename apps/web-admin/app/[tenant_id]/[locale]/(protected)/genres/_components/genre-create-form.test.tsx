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

import { GenreCreateForm } from "./genre-create-form";

const { save } = vi.hoisted(() => ({
  save: { current: Promise.withResolvers<ActionForm.State>() },
}));

vi.mock("../_lib/actions", () => ({
  createGenreAction: () => save.current.promise,
}));

vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

afterEach(() => {
  cleanup();
  // A submission left in flight would hold back the next test's transitions.
  save.current.resolve(null);
  save.current = Promise.withResolvers<ActionForm.State>();
});

describe("GenreCreateForm", () => {
  // The Action carries what the form held when it was submitted, so a change
  // made while it is in flight would sit under the success message unsaved.
  it("closes the new genre's name while its creation is in flight", async () => {
    render(
      <GenreCreateForm
        namePlaceholder="Romance"
        tenantId="TENANT001"
        tenantLocales={null}
      />
    );
    const field = screen.getByRole("textbox", { name: /Genre name/u });

    fireEvent.change(field, { target: { value: "Mystery" } });
    expect(field.matches(":disabled")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Create genre" }));

    await waitFor(() => {
      expect(field.matches(":disabled")).toBe(true);
    });

    save.current.resolve({ message: "Could not create.", ok: false });
    await waitFor(() => {
      expect(field.matches(":disabled")).toBe(false);
    });
  });
});
