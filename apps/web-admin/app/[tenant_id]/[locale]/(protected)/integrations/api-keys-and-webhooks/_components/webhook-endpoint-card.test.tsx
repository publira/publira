// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import type * as ActionForm from "@publira/ui-components/action-form";
import { cleanup } from "@testing-library/react";
import { afterEach, describe, it, vi } from "vitest";

import { expectConfirmedSubmission } from "#components/confirm-button.testing";
import type { ConfirmedAction } from "#components/confirm-button.testing";

import { WebhookEndpointCard } from "./webhook-endpoint-card";

const { remove, rotate } = vi.hoisted(() => ({
  remove: vi.fn<ConfirmedAction>(),
  rotate: vi.fn<ConfirmedAction>(),
}));

vi.mock("../_lib/actions", () => ({
  deleteWebhookEndpointAction: (
    previousState: ActionForm.State,
    formData: FormData
  ) => remove(previousState, formData),
  rotateWebhookSecretAction: (
    previousState: ActionForm.State,
    formData: FormData
  ) => rotate(previousState, formData),
  sendTestWebhookAction: vi.fn(),
  updateWebhookEndpointAction: vi.fn(),
}));

vi.mock("#components/reauthentication", () => ({ Request: () => null }));

vi.mock("#lib/get-messages", () => ({
  getMessages: () => Promise.resolve(bindMessages(sharedCatalog("en"), "en")),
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

const card = () =>
  WebhookEndpointCard({
    endpoint: {
      createdAt: "2026-10-10T00:00:00Z",
      enabled: true,
      eventTypes: [],
      id: "ENDPOINT001",
      secretHint: "whsec_…abcd",
      unknownEventTypes: [],
      updatedAt: "2026-10-10T00:00:00Z",
      url: "https://example.com/hook",
    },
    locale: "en",
    tenantId: "TENANT001",
    timeZone: "UTC",
  });

afterEach(cleanup);

describe("WebhookEndpointCard", () => {
  it("deletes the endpoint only once it is confirmed", async () => {
    await expectConfirmedSubmission({
      action: remove,
      confirm: "Delete the endpoint",
      sends: { endpoint_id: "ENDPOINT001", tenant_id: "TENANT001" },
      title: "Delete this endpoint?",
      trigger: "Delete",
      ui: await card(),
    });
  });

  it("rotates the signing secret only once it is confirmed", async () => {
    await expectConfirmedSubmission({
      action: rotate,
      confirm: "Rotate the secret",
      sends: { endpoint_id: "ENDPOINT001", tenant_id: "TENANT001" },
      title: "Rotate the signing secret?",
      trigger: "Rotate secret",
      ui: await card(),
    });
  });
});
