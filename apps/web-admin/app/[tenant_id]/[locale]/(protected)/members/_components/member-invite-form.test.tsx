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

import { MemberInviteForm } from "./member-invite-form";

const { save } = vi.hoisted(() => ({
  save: { current: Promise.withResolvers<ActionForm.State>() },
}));

vi.mock("../_lib/actions", () => ({
  createTenantAdminInvitationAction: () => save.current.promise,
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

describe("MemberInviteForm", () => {
  // The Action carries what the form held when it was submitted, so a change
  // made while it is in flight would sit under the success message unsaved.
  it("closes the address while the invitation is in flight", async () => {
    render(<MemberInviteForm tenantId="TENANT001" />);

    const field = screen.getByRole("textbox", {
      name: /Email address to invite/u,
    });

    fireEvent.change(field, { target: { value: "editor@example.com" } });
    expect(field.matches(":disabled")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Send invitation" }));

    await waitFor(() => {
      expect(field.matches(":disabled")).toBe(true);
    });

    save.current.resolve({ message: "Could not invite.", ok: false });
    await waitFor(() => {
      expect(field.matches(":disabled")).toBe(false);
    });
  });

  // Sending the form without looking at the role must not hand out the one
  // that can change the staff.
  it("offers Editor as the role until another is chosen", () => {
    render(<MemberInviteForm tenantId="TENANT001" />);

    expect(screen.getByRole("combobox", { name: /Role/u }).textContent).toBe(
      "Editor"
    );
  });
});
