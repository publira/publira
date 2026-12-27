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

import { ApiKeyRevokeButton } from "./api-key-revoke-button";

const revoke = vi.fn<ConfirmedAction>();

vi.mock("../_lib/actions", () => ({
  revokeApiKeyAction: (previousState: ActionForm.State, formData: FormData) =>
    revoke(previousState, formData),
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

vi.mock("#lib/get-messages", () => ({
  getMessages: () => Promise.resolve(bindMessages(sharedCatalog("en"), "en")),
}));

afterEach(cleanup);

describe("ApiKeyRevokeButton", () => {
  it("revokes the key only once it is confirmed", async () => {
    await expectConfirmedSubmission({
      action: revoke,
      confirm: "Revoke the key",
      sends: {
        api_key_id: "APIKEY001",
        tenant_id: "TENANT001",
      },
      title: "Revoke this API key?",
      trigger: "Revoke Ledger export",
      ui: await ApiKeyRevokeButton({
        apiKey: { id: "APIKEY001", name: "Ledger export" },
        tenantId: "TENANT001",
      }),
    });
  });
});
