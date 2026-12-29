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

import { CreatorRoleManager } from "./creator-role-manager";

const { save } = vi.hoisted(() => ({
  save: { current: Promise.withResolvers<ActionForm.State>() },
}));

vi.mock("../_lib/actions", () => ({
  createCreatorRoleAction: () => save.current.promise,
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

// The real input is an async Server Component, which a client render cannot
// run; the same control without its catalog placeholder stands in for it.
vi.mock("./creator-role-name-input", async () => {
  const { Input } = await import("@publira/ui-components/input");

  return { CreatorRoleNameInput: () => <Input name="name" type="text" /> };
});

afterEach(() => {
  cleanup();
  // A submission left in flight would hold back the next test's transitions.
  save.current.resolve(null);
  save.current = Promise.withResolvers<ActionForm.State>();
});

describe("CreatorRoleManager", () => {
  // The Action carries what the form held when it was submitted, so a change
  // made while it is in flight would sit under the success message unsaved.
  it("closes the new role's name while its creation is in flight", async () => {
    render(
      <CreatorRoleManager canEdit creatorRoles={[]} tenantId="TENANT001" />
    );
    const field = screen.getByRole("textbox", { name: /Role name/u });

    fireEvent.change(field, { target: { value: "Colorist" } });
    expect(field.matches(":disabled")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Create role" }));

    await waitFor(() => {
      expect(field.matches(":disabled")).toBe(true);
    });

    save.current.resolve({ message: "Could not create.", ok: false });
    await waitFor(() => {
      expect(field.matches(":disabled")).toBe(false);
    });
  });

  it("offers a tenant auditor no new role", () => {
    render(
      <CreatorRoleManager
        canEdit={false}
        creatorRoles={[]}
        tenantId="TENANT001"
      />
    );

    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Create role" })).toBeNull();
  });
});
