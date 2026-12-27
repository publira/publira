// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import type * as ActionForm from "@publira/ui-components/action-form";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminPageTestProvider } from "#components/admin-page-test-provider";
import { expectConfirmedSubmission } from "#components/confirm-button.testing";
import type { ConfirmedAction } from "#components/confirm-button.testing";
import { renderServerComponent } from "#lib/render-server-component";

import { PasswordSignInSection } from "./password-sign-in-section";

const update = vi.fn<ConfirmedAction>();

vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

vi.mock("../_lib/console-client-actions", () => ({
  setConsolePasswordSignInAction: (
    previousState: ActionForm.State,
    formData: FormData
  ) => update(previousState, formData),
}));

vi.mock("#components/reauthentication", () => ({ Request: () => null }));

const renderSection = (props: { disabled: boolean; hasClient: boolean }) =>
  renderServerComponent(
    <AdminPageTestProvider>
      <PasswordSignInSection {...props} revision={3n} tenantId="TENANT001" />
    </AdminPageTestProvider>
  );

const turnOff = () =>
  screen.getByRole<HTMLButtonElement>("button", { name: "Turn off" });

afterEach(cleanup);

describe("PasswordSignInSection", () => {
  it("can be turned off once the console has a client", async () => {
    await renderSection({ disabled: false, hasClient: true });

    expect(screen.getByText("On")).toBeDefined();
    expect(turnOff().disabled).toBe(false);
    expect(screen.queryByText(/^Set up a Google/u)).toBeNull();
  });

  it("cannot be turned off without a client, and says why", async () => {
    await renderSection({ disabled: false, hasClient: false });

    expect(turnOff().disabled).toBe(true);
    expect(screen.getByText(/^Set up a Google/u)).toBeDefined();
  });

  it("can only be turned on while it is off", async () => {
    await renderSection({ disabled: true, hasClient: true });

    expect(screen.getByText("Off")).toBeDefined();
    expect(screen.getByRole("button", { name: "Turn on" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Turn off" })).toBeNull();
  });

  it("turns password sign-in off only once it is confirmed", async () => {
    await expectConfirmedSubmission({
      action: update,
      confirm: "Turn off",
      sends: { password_sign_in: "off", revision: "3", tenant_id: "TENANT001" },
      title: "Turn off password sign-in?",
      trigger: "Turn off",
      ui: (
        <PasswordSignInSection
          disabled={false}
          hasClient
          revision={3n}
          tenantId="TENANT001"
        />
      ),
    });
  });
});
