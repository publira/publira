// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import {
  cleanup,
  fireEvent,
  render as renderBase,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminLocaleTestProvider } from "#components/admin-locale-test-provider";
import type {
  MailEventProvider,
  TenantMailEventSettings,
} from "#lib/mail-event-settings-shared";

import type { TenantMailEventSettingsFormState } from "../email-types";
import { TenantMailEventSettingsForm } from "./tenant-mail-event-settings-form";

const { action } = vi.hoisted(() => ({
  action: {
    current: (
      _state: TenantMailEventSettingsFormState,
      _formData: FormData
    ): Promise<TenantMailEventSettingsFormState> => Promise.resolve(null),
  },
}));

vi.mock("../_lib/actions", () => ({
  updateTenantMailEventSettingsAction: (
    state: TenantMailEventSettingsFormState,
    formData: FormData
  ) => action.current(state, formData),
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

const TOPIC_ARN = "arn:aws:sns:us-east-1:123456789012:publira-mail-events";

const providers: MailEventProvider[] = [
  {
    displayName: "Mailgun",
    fields: [{ name: "webhook_signing_key", required: true, secret: true }],
    id: "mailgun",
    webhookPath: "/api/v1/webhook/mail-events/mailgun",
  },
  {
    displayName: "SendGrid",
    fields: [{ name: "verification_key", required: true, secret: false }],
    id: "sendgrid",
    webhookPath: "/api/v1/webhook/mail-events/sendgrid",
  },
  {
    displayName: "Amazon SES",
    fields: [
      { name: "webhook_token", required: true, secret: true },
      { name: "topic_arn", required: true, secret: false },
    ],
    id: "ses",
    webhookPath: "/api/v1/webhook/mail-events/ses",
  },
];

const unsetSettings: TenantMailEventSettings = {
  enabled: false,
  fields: [],
  provider: "",
  ready: false,
  revision: 0n,
};

const readySettings: TenantMailEventSettings = {
  enabled: true,
  fields: [
    { configured: true, hint: "to••••••••KLMN", name: "webhook_token" },
    { configured: true, hint: TOPIC_ARN, name: "topic_arn" },
  ],
  provider: "ses",
  ready: true,
  revision: 3n,
};

const OWN_SMTP_ONLY = /apply only to mail sent through this tenant's own SMTP/u;

const renderForm = (
  props: Partial<ComponentProps<typeof TenantMailEventSettingsForm>> = {}
) =>
  renderBase(
    <TenantMailEventSettingsForm
      initialSettings={unsetSettings}
      providers={providers}
      sendsThroughPlatform={false}
      tenantId="TENANT001"
      webhookOrigin="https://comics.example"
      {...props}
    />,
    {
      wrapper: ({ children }) => (
        <AdminLocaleTestProvider locale="en">
          {children}
        </AdminLocaleTestProvider>
      ),
    }
  );

const chooseProvider = async (name: string) => {
  const select = screen.getByRole("combobox", { name: "Mail provider" });

  fireEvent.click(select);
  fireEvent.keyDown(select, { key: "ArrowDown" });
  fireEvent.keyDown(await screen.findByRole("option", { name }), {
    key: "Enter",
  });
};

afterEach(() => {
  cleanup();
  action.current = () => Promise.resolve(null);
});

describe("TenantMailEventSettingsForm", () => {
  it("is off until a provider is saved, and opens on the first one", () => {
    renderForm();

    expect(screen.getByText("Not set")).toBeDefined();
    expect(
      screen
        .getByRole("checkbox", {
          name: "Accept bounce and complaint reports",
        })
        .getAttribute("aria-checked")
    ).toBe("false");
    expect(
      screen.getByRole("combobox", { name: "Mail provider" }).textContent
    ).toContain("Mailgun");
    expect(screen.getByLabelText("HTTP webhook signing key")).toBeDefined();
    expect(
      screen.getByText(
        "https://comics.example/api/v1/webhook/mail-events/mailgun"
      )
    ).toBeDefined();
  });

  it("says the settings have no effect only while the tenant's mail goes through the platform", () => {
    renderForm({ sendsThroughPlatform: true });
    expect(screen.getByText(OWN_SMTP_ONLY)).toBeDefined();

    cleanup();

    renderForm();
    expect(screen.queryByText(OWN_SMTP_ONLY)).toBeNull();
  });

  it("names SendGrid's verification key and says where it comes from", async () => {
    renderForm();

    await chooseProvider("SendGrid");

    expect(await screen.findByLabelText("Verification key")).toBeDefined();
    expect(
      screen.getByText(/^The public key SendGrid shows for the event webhook/u)
    ).toBeDefined();
    expect(
      screen.getByText(
        "https://comics.example/api/v1/webhook/mail-events/sendgrid"
      )
    ).toBeDefined();
  });

  it("shows a stored secret as its hint alone, and the topic as it is", () => {
    renderForm({ initialSettings: readySettings });

    expect(screen.getByText("Ready")).toBeDefined();
    expect(
      screen.getByDisplayValue("to••••••••KLMN").hasAttribute("disabled")
    ).toBe(true);
    expect(screen.getByDisplayValue(TOPIC_ARN)).toBeDefined();
    expect(
      screen.getByText(
        "https://events:<token>@comics.example/api/v1/webhook/mail-events/ses"
      )
    ).toBeDefined();
  });

  it("warns that choosing another provider deletes the stored credentials", async () => {
    renderForm({ initialSettings: readySettings });

    await chooseProvider("Mailgun");

    expect(
      await screen.findByText(
        "Saving with a different provider deletes the credentials stored for Amazon SES."
      )
    ).toBeDefined();
  });

  it("posts the revision it was rendered with and shows what the save answered", async () => {
    let posted: FormData | undefined;

    action.current = (_state, formData) => {
      posted = formData;

      return Promise.resolve({
        message: "Reload the page and enter the change again.",
        ok: false,
      });
    };

    renderForm({ initialSettings: readySettings });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText("Reload the page and enter the change again.")
    ).toBeDefined();
    await waitFor(() => expect(posted?.get("revision")).toBe("3"));
    expect(posted?.get("tenant_id")).toBe("TENANT001");
    expect(posted?.get("provider")).toBe("ses");
    expect(posted?.get("enabled")).toBe("on");
  });

  it("offers no save while the settings could not be read", () => {
    renderForm({
      initialSettings: undefined,
      loadErrorMessage: "Could not load the bounce and complaint settings.",
    });

    expect(
      screen.getByText("Could not load the bounce and complaint settings.")
    ).toBeDefined();
    expect(
      screen.getByRole("button", { name: "Save" }).hasAttribute("disabled")
    ).toBe(true);
  });
});
