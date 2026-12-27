// @vitest-environment jsdom

import { WebhookEventType } from "@publira/api-client/admin/webhook";
import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import * as ActionForm from "@publira/ui-components/action-form";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { WebhookEndpointFields } from "./webhook-endpoint-fields";

const { mockUpdateApi } = vi.hoisted(() => ({ mockUpdateApi: vi.fn() }));

vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

vi.mock("next/cache", () => ({
  cacheLife: vi.fn(),
  cacheTag: vi.fn(),
  updateTag: vi.fn(),
}));

vi.mock("#lib/locale", () => ({
  getAdminLocale: () => Promise.resolve("en"),
}));

vi.mock("#lib/csrf", () => ({ assertSameOrigin: vi.fn() }));

vi.mock("#lib/session", () => ({
  getAccessToken: () => Promise.resolve("session-token"),
}));

vi.mock("#lib/api-client", () => ({
  apiClient: { webhooks: { updateWebhookEndpoint: mockUpdateApi } },
  withSessionHeaders: (sessionId: string) => ({
    headers: { Authorization: `Bearer ${sessionId}` },
  }),
}));

// The step-up token is read from a cookie these tests do not set.
vi.mock("#lib/step-up", () => ({
  stepUpCallOptions: (sessionId: string) =>
    Promise.resolve({ headers: { Authorization: `Bearer ${sessionId}` } }),
}));

const TENANT_ID = "0194f3c0-0000-7000-8000-000000000001";
const ENDPOINT_ID = "018f2000-0001-7000-8000-000000000001";

/** A value no release of this console has a name for. */
const UNKNOWN_EVENT_TYPE = 99;

// Evaluating the Action's module graph for the first time takes far longer
// than any test's own work, so it is paid here rather than inside a timeout.
beforeAll(async () => {
  await import("../_lib/actions");
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const noSave = () => Promise.resolve(null);

/** The fields of a saved endpoint, in the form the card posts them from. */
const renderEndpointForm = (
  defaultEventTypes: Parameters<
    typeof WebhookEndpointFields
  >[0]["defaultEventTypes"]
) => {
  render(
    <ActionForm.Root action={noSave}>
      <input name="tenant_id" type="hidden" value={TENANT_ID} />
      <input name="endpoint_id" type="hidden" value={ENDPOINT_ID} />
      <WebhookEndpointFields
        defaultEnabled
        defaultEventTypes={defaultEventTypes}
        defaultUrl="https://hooks.example.com/v1"
        unknownEventTypes={[UNKNOWN_EVENT_TYPE]}
      />
    </ActionForm.Root>
  );

  const url = screen.getByRole<HTMLInputElement>("textbox", {
    name: /^URL/u,
  });

  fireEvent.change(url, {
    target: { value: "https://hooks.example.com/v2" },
  });

  if (!url.form) {
    throw new Error("the fields should sit in a form");
  }

  return url.form;
};

describe("WebhookEndpointFields", () => {
  it("shows an event this console has no word for as checked and not editable", () => {
    renderEndpointForm(["purchase.completed"]);

    const checkbox = screen.getByRole("checkbox", {
      name: "Event this console cannot edit",
    });

    expect(checkbox.getAttribute("aria-checked")).toBe("true");
    expect(checkbox.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByText(String(UNKNOWN_EVENT_TYPE))).toBeTruthy();
  });

  it.each([
    [
      "with the events it names",
      ["purchase.completed"] as const,
      [WebhookEventType.PURCHASE_COMPLETED, UNKNOWN_EVENT_TYPE],
    ],
    ["when it names no other", [] as const, [UNKNOWN_EVENT_TYPE]],
  ])(
    "keeps an event this console has no word for when only the URL changes, %s",
    async (_, defaultEventTypes, expectedEventTypes) => {
      mockUpdateApi.mockResolvedValueOnce({ endpoint: { id: ENDPOINT_ID } });
      const form = renderEndpointForm(defaultEventTypes);
      const { updateWebhookEndpointAction } = await import("../_lib/actions");

      const result = await updateWebhookEndpointAction(
        null,
        new FormData(form)
      );

      expect(result).toEqual({ message: "The endpoint was saved.", ok: true });
      expect(mockUpdateApi).toHaveBeenCalledWith(
        {
          enabled: true,
          endpointId: ENDPOINT_ID,
          eventTypes: expectedEventTypes,
          tenant: { tenantId: TENANT_ID },
          url: "https://hooks.example.com/v2",
        },
        { headers: { Authorization: "Bearer session-token" } }
      );
    }
  );
});
