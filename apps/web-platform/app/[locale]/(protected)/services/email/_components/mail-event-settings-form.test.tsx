// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MessageProps } from "#components/message";
import { PlatformOperatorFieldset } from "#components/platform-operator-fieldset";
import { verifyPlatformSession } from "#lib/auth-session";
import type {
  MailEventProvider,
  PlatformMailEventSettings,
} from "#lib/mail-event-settings-shared";
import { getMessagesFor } from "#lib/messages";
import type { PlatformMessageAccessor } from "#lib/messages";

import { MailEventSettingsForm } from "./mail-event-settings-form";

/** The catalog the mocked copy renders from, once a test resolves it. */
interface CatalogState {
  t?: PlatformMessageAccessor;
}

const state = vi.hoisted((): CatalogState => ({}));
const { mockAction } = vi.hoisted(() => ({ mockAction: vi.fn() }));

vi.mock("#components/message", () => ({
  Message: ({ message, values }: MessageProps) => state.t?.(message, values),
}));

vi.mock("#components/client-message", () => ({
  useClientMessages: () => state.t,
}));

vi.mock("#components/reauthentication", () => ({ Request: () => null }));

vi.mock("#lib/auth-session", () => ({ verifyPlatformSession: vi.fn() }));

vi.mock("../_lib/mail-event-actions", () => ({
  updatePlatformMailEventSettingsAction: mockAction,
}));

const providers: MailEventProvider[] = [
  {
    displayName: "Mailgun",
    fields: [
      {
        minLength: 0,
        name: "webhook_signing_key",
        required: true,
        secret: true,
      },
    ],
    id: "mailgun",
    webhookPath: "/api/v1/webhook/mail-events/mailgun",
  },
  {
    displayName: "SendGrid",
    fields: [
      {
        minLength: 0,
        name: "verification_key",
        required: true,
        secret: false,
      },
    ],
    id: "sendgrid",
    webhookPath: "/api/v1/webhook/mail-events/sendgrid",
  },
  {
    displayName: "Amazon SES",
    fields: [
      { minLength: 32, name: "webhook_token", required: true, secret: true },
      { minLength: 0, name: "topic_arn", required: true, secret: false },
    ],
    id: "ses",
    webhookPath: "/api/v1/webhook/mail-events/ses",
  },
];

const unset: PlatformMailEventSettings = {
  enabled: false,
  fields: [],
  provider: "",
  ready: false,
  revision: 0n,
};

const storedSes: PlatformMailEventSettings = {
  enabled: true,
  fields: [
    { configured: true, hint: "ab••••yz", name: "webhook_token" },
    {
      configured: true,
      hint: "arn:aws:sns:us-east-1:123456789012:publira-mail-events",
      name: "topic_arn",
    },
  ],
  provider: "ses",
  ready: true,
  revision: 3n,
};

const form = (settings: PlatformMailEventSettings) => (
  <MailEventSettingsForm
    providers={providers}
    settings={settings}
    webhookOrigin="https://platform.example.com"
  />
);

const chooseProvider = async (name: string) => {
  const select = screen.getByRole("combobox", { name: "Mail provider" });

  fireEvent.click(select);
  fireEvent.keyDown(select, { key: "ArrowDown" });
  fireEvent.keyDown(await screen.findByRole("option", { name }), {
    key: "Enter",
  });
};

beforeEach(async () => {
  state.t = await getMessagesFor("en");
  mockAction.mockReset();
  mockAction.mockResolvedValue({ message: "Saved.", ok: true });
});

afterEach(() => {
  cleanup();
});

describe("MailEventSettingsForm", () => {
  it.each([
    ["Mailgun", ["HTTP webhook signing key"], "https://platform.example.com"],
    ["SendGrid", ["Verification key"], "https://platform.example.com"],
    [
      "Amazon SES",
      ["Webhook token", "SNS topic ARN"],
      "https://events:<token>@platform.example.com",
    ],
  ])(
    "asks for what %s declares and shows the URL to register there",
    async (name, labels, origin) => {
      render(form(unset));
      await chooseProvider(name);

      await waitFor(() => {
        for (const label of labels) {
          expect(screen.getByLabelText(label)).toBeTruthy();
        }
      });

      const id = providers.find(
        (provider) => provider.displayName === name
      )?.id;

      expect(
        screen.getByText(`${origin}/api/v1/webhook/mail-events/${id}`)
      ).toBeTruthy();
      expect(
        screen.getByRole("button", { name: "Copy the webhook URL" })
      ).toBeTruthy();
    }
  );

  it("shows a stored secret only as its hint, and posts the revision", async () => {
    render(form(storedSes));

    expect(screen.getByText("Ready")).toBeTruthy();
    expect(screen.getByLabelText("Webhook token")).toHaveProperty(
      "value",
      "ab••••yz"
    );

    fireEvent.click(
      screen.getByRole("checkbox", { name: "Act on the reports" })
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(mockAction).toHaveBeenCalled();
    });

    const posted = Object.fromEntries(mockAction.mock.lastCall?.[1] ?? []);

    expect(posted).toMatchObject({
      credential_webhook_token_mode: "keep",
      provider: "ses",
      revision: "3",
    });
    expect(posted).not.toHaveProperty("credential_webhook_token");
    expect(posted).not.toHaveProperty("enabled");
  });

  it("warns that another provider's save deletes the stored credentials", async () => {
    render(form(storedSes));
    await chooseProvider("Mailgun");

    await expect(
      screen.findByText(
        "Saving with a different provider deletes the credentials stored for Amazon SES."
      )
    ).resolves.toBeTruthy();
  });

  it("shows an auditor the stored settings with every control disabled", async () => {
    vi.mocked(verifyPlatformSession).mockResolvedValue({
      name: "Avery Quinn",
      publicId: "operator_001",
      role: "platform_auditor",
    });

    render(await PlatformOperatorFieldset({ children: form(storedSes) }));

    expect(screen.getByLabelText("SNS topic ARN")).toHaveProperty(
      "value",
      "arn:aws:sns:us-east-1:123456789012:publira-mail-events"
    );

    const controls = ["button", "checkbox", "combobox", "textbox"].flatMap(
      (role) => screen.queryAllByRole(role)
    );

    expect(controls).toContain(screen.getByRole("button", { name: "Save" }));
    expect(
      controls.filter(
        (control) =>
          !control.matches(":disabled") &&
          control.getAttribute("aria-disabled") !== "true"
      )
    ).toEqual([]);
  });

  it("closes the save while the settings could not be read", () => {
    render(<MailEventSettingsForm loadErrorMessage="Could not load." />);

    expect(screen.getByText("Could not load.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Save" })).toHaveProperty(
      "disabled",
      true
    );
  });
});
