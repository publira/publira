// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import * as ActionForm from "@publira/ui-components/action-form";
import * as Field from "@publira/ui-components/field";
import * as ProviderEnabled from "@publira/ui-components/provider-enabled";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import * as StoredKeyField from "./stored-key-field";

vi.mock("#components/message", () => ({
  Message: ({ message }: { message: MessageKey<SharedMessages> }) =>
    bindMessages(sharedCatalog("en"), "en")(message),
}));

const REFUSAL = "This is not a private key.";

const refuse = (): Promise<ActionForm.State> =>
  Promise.resolve({
    fieldErrors: { signingKey: REFUSAL },
    message: "Please check the information you entered.",
    ok: false,
  });

const renderField = ({ configured }: { configured: boolean }) => {
  render(
    <ActionForm.Root action={refuse}>
      <ProviderEnabled.Root initialEnabled>
        <StoredKeyField.Root
          accept=".p8"
          configured={configured}
          fieldError="signingKey"
          hint={configured ? "••••••••wIBAQQg" : ""}
          name="signing_key"
        >
          <StoredKeyField.Label>Signing key</StoredKeyField.Label>
          <StoredKeyField.Content>
            <Field.Description>Issued by the provider.</Field.Description>
          </StoredKeyField.Content>
        </StoredKeyField.Root>
      </ProviderEnabled.Root>
      <button type="submit">Save</button>
    </ActionForm.Root>
  );
};

const click = (name: string) => {
  fireEvent.click(screen.getByRole("button", { name }));
};

const posted = (name: string) => {
  const { form } = screen.getByRole<HTMLButtonElement>("button", {
    name: "Save",
  });

  if (!form) {
    throw new Error("the save button belongs to no form");
  }

  return new FormData(form).get(name);
};

const fileInput = () =>
  screen.getByLabelText<HTMLInputElement>(/^Signing key/u);

afterEach(cleanup);

describe("StoredKeyField", () => {
  it("asks for a key as a file or pasted text where none is stored", () => {
    renderField({ configured: false });

    expect(fileInput().type).toBe("file");
    expect(fileInput().name).toBe("signing_key_file");
    expect(fileInput().accept).toBe(".p8");
    expect(
      screen
        .getByRole("textbox", { name: "Or paste the contents" })
        .getAttribute("name")
    ).toBe("signing_key");
    expect(screen.getByText("*")).toBeDefined();
    expect(screen.getByText("Issued by the provider.")).toBeDefined();
    expect(posted("signing_key_mode")).toBe("replace");
    expect(posted("signing_key_configured")).toBe("0");
    expect(
      screen.queryByRole("button", { name: "Cancel the change" })
    ).toBeNull();
  });

  it("shows a stored key only as its mask", () => {
    renderField({ configured: true });

    const hint = screen.getByRole<HTMLInputElement>("textbox", {
      name: "Signing key",
    });

    expect(hint.value).toBe("••••••••wIBAQQg");
    expect(hint.disabled).toBe(true);
    expect(screen.getByText("Issued by the provider.")).toBeDefined();
    expect(posted("signing_key_mode")).toBe("keep");
    expect(posted("signing_key_configured")).toBe("1");
    expect(posted("signing_key")).toBeNull();
  });

  it("goes back to the stored key from a replacement", () => {
    renderField({ configured: true });

    click("Replace");
    expect(posted("signing_key_mode")).toBe("replace");
    expect(fileInput().type).toBe("file");

    click("Cancel the change");
    expect(posted("signing_key_mode")).toBe("keep");
    expect(
      screen.getByRole<HTMLInputElement>("textbox", { name: "Signing key" })
        .value
    ).toBe("••••••••wIBAQQg");
  });

  it("goes back to the stored key from a removal", () => {
    renderField({ configured: true });

    click("Remove");
    expect(posted("signing_key_mode")).toBe("clear");
    expect(
      screen.getByText("The stored key is removed when you save.")
    ).toBeDefined();
    expect(screen.queryByText("Issued by the provider.")).toBeNull();

    click("Keep the key");
    expect(posted("signing_key_mode")).toBe("keep");
  });

  it.each([
    { mode: "keep", open: undefined },
    { mode: "replace", open: "Replace" },
    { mode: "clear", open: "Remove" },
  ])("says why the key was refused in $mode mode", async ({ mode, open }) => {
    renderField({ configured: true });

    if (open) {
      click(open);
    }

    expect(posted("signing_key_mode")).toBe(mode);
    await act(() => {
      click("Save");
    });

    expect(screen.getAllByText(REFUSAL)).toHaveLength(1);
  });
});
