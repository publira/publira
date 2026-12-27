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

import { PasswordChangeForm } from "./password-change-form";

const { mockChangePasswordAction } = vi.hoisted(() => ({
  mockChangePasswordAction: vi.fn<() => Promise<ActionForm.State>>(),
}));

vi.mock("../_lib/password-actions", () => ({
  changePasswordAction: mockChangePasswordAction,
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

const fields = () => [
  screen.getByLabelText<HTMLInputElement>(/^Current password/u),
  screen.getByLabelText<HTMLInputElement>(/^New password/u),
  screen.getByLabelText<HTMLInputElement>(/^Confirm new password/u),
];

const submit = (answer: ActionForm.State) => {
  mockChangePasswordAction.mockResolvedValueOnce(answer);

  for (const field of fields()) {
    fireEvent.change(field, { target: { value: "typed-password" } });
  }

  fireEvent.click(screen.getByRole("button", { name: "Change password" }));
};

afterEach(cleanup);

describe("PasswordChangeForm", () => {
  it.each([
    ["current_password", 0],
    ["new_password", 1],
    ["confirm_password", 2],
  ])("shows a refusal of %s on its own field", async (name, index) => {
    render(<PasswordChangeForm tenantId="TENANT001" />);

    submit({
      fieldErrors: { [name]: "Refused." },
      message: "Check the form.",
      ok: false,
    });

    expect(await screen.findByText("Refused.")).toBeDefined();
    expect(
      fields().map((field) => field.getAttribute("aria-invalid") === "true")
    ).toStrictEqual([0, 1, 2].map((position) => position === index));
  });

  it("empties the fields once the password is changed", async () => {
    render(<PasswordChangeForm tenantId="TENANT001" />);

    submit({ message: "Changed.", ok: true });

    expect(await screen.findByText("Changed.")).toBeDefined();
    await waitFor(() => {
      expect(fields().map((field) => field.value)).toStrictEqual(["", "", ""]);
    });
  });
});
