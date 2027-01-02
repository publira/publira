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

import { ProviderMfaSection } from "./provider-mfa-section";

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
  setConsoleProviderMfaAction: (
    previousState: ActionForm.State,
    formData: FormData
  ) => update(previousState, formData),
}));

vi.mock("#components/reauthentication", () => ({ Request: () => null }));

const renderSection = (props: { accepted: boolean; hasOwnClient: boolean }) =>
  renderServerComponent(
    <AdminPageTestProvider>
      <ProviderMfaSection {...props} revision={3n} tenantId="TENANT001" />
    </AdminPageTestProvider>
  );

afterEach(cleanup);

describe("ProviderMfaSection", () => {
  it("cannot be turned on without a client of the console's own, and says why", async () => {
    await renderSection({ accepted: false, hasOwnClient: false });

    expect(screen.getByText("Off")).toBeDefined();
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: "Turn on" })
        .disabled
    ).toBe(true);
    expect(
      screen.getByText(/that only this console uses to turn it on/u)
    ).toBeDefined();
  });

  it("can only be turned off while it is on", async () => {
    await renderSection({ accepted: true, hasOwnClient: true });

    expect(screen.getByText("On")).toBeDefined();
    expect(screen.getByRole("button", { name: "Turn off" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Turn on" })).toBeNull();
  });

  it("leaves the second factor to the providers only once it is confirmed", async () => {
    await expectConfirmedSubmission({
      action: update,
      confirm: "Turn on",
      sends: { provider_mfa: "on", revision: "3", tenant_id: "TENANT001" },
      title: "Leave multi-factor authentication to Google and Microsoft?",
      trigger: "Turn on",
      ui: (
        <ProviderMfaSection
          accepted={false}
          hasOwnClient
          revision={3n}
          tenantId="TENANT001"
        />
      ),
    });
  });
});
