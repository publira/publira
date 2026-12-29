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

import { AcceptInviteForm } from "./accept-invite-form";

/** The answer the mocked Action gives, and the form it was submitted. */
interface PendingSubmission {
  current: PromiseWithResolvers<ActionForm.State>;
  formData?: FormData;
}

const { save } = vi.hoisted(() => {
  const submission: PendingSubmission = {
    current: Promise.withResolvers<ActionForm.State>(),
  };

  return { save: submission };
});

vi.mock("../_lib/actions", () => ({
  acceptInviteAction: (
    _previousState: ActionForm.State,
    formData: FormData
  ) => {
    save.formData = formData;

    return save.current.promise;
  },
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

// The real field is an async Server Component, which a client render cannot
// run; the same control without its catalog placeholder stands in for it.
vi.mock("./name-field", async () => {
  const Field = await import("@publira/ui-components/field");
  const { Input } = await import("@publira/ui-components/input");

  return {
    NameField: () => (
      <Field.Root>
        <Field.Label>Full name</Field.Label>
        <Field.Content>
          <Input name="name" type="text" />
        </Field.Content>
      </Field.Root>
    ),
  };
});

const fields = () => [
  screen.getByRole("textbox", { name: /Full name/u }),
  screen.getByLabelText(/^Password\b(?! \(confirm\))/u),
  screen.getByLabelText(/Password \(confirm\)/u),
];

afterEach(() => {
  cleanup();
  // A submission left in flight would hold back the next test's transitions.
  save.current.resolve(null);
  save.current = Promise.withResolvers<ActionForm.State>();
  save.formData = undefined;
});

describe("AcceptInviteForm", () => {
  // The Action carries what the form held when it was submitted, so a change
  // made while it is in flight would sit under the success message unsaved.
  it("closes the new account's fields while the acceptance is in flight", async () => {
    render(
      <AcceptInviteForm
        accountExists={false}
        tenantId="TENANT001"
        token="TOKEN001"
      />
    );

    const [name, password, confirmation] = fields();
    fireEvent.change(name, { target: { value: "Grace Hopper" } });
    fireEvent.change(password, { target: { value: "correct horse" } });
    fireEvent.change(confirmation, { target: { value: "correct horse" } });

    for (const field of fields()) {
      expect(field.matches(":disabled")).toBe(false);
    }

    fireEvent.click(screen.getByRole("button", { name: "Accept invitation" }));

    await waitFor(() => {
      for (const field of fields()) {
        expect(field.matches(":disabled")).toBe(true);
      }
    });

    save.current.resolve({ message: "Could not accept.", ok: false });
    await waitFor(() => {
      expect(fields()[0].matches(":disabled")).toBe(false);
    });
  });

  it("asks an existing account for no name or password, and posts that the account exists", async () => {
    render(
      <AcceptInviteForm accountExists tenantId="TENANT001" token="TOKEN001" />
    );

    expect(
      screen.getByText(
        "Accept as an existing account. You can sign in with this email address after accepting."
      )
    ).toBeDefined();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByLabelText(/Password/u)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Accept invitation" }));

    await waitFor(() => {
      expect(save.formData).toBeDefined();
    });
    expect(Object.fromEntries(save.formData ?? [])).toEqual({
      account_exists: "true",
      tenant_id: "TENANT001",
      token: "TOKEN001",
    });

    save.current.resolve({ message: "Could not accept.", ok: false });
    expect(await screen.findByText("Could not accept.")).toBeDefined();
  });
});
