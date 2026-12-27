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

import { RemoveConsoleClient } from "./console-client-section";

const remove = vi.fn<ConfirmedAction>();

vi.mock("../_lib/console-client-actions", () => ({
  removeConsoleClientAction: (
    previousState: ActionForm.State,
    formData: FormData
  ) => remove(previousState, formData),
}));

vi.mock("#components/reauthentication", () => ({ Request: () => null }));

vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

afterEach(cleanup);

describe("RemoveConsoleClient", () => {
  it("removes the console's own client only once it is confirmed", async () => {
    await expectConfirmedSubmission({
      action: remove,
      confirm: "Remove",
      sends: { provider: "google", revision: "3", tenant_id: "TENANT001" },
      title: "Remove the Google client?",
      trigger: "Remove",
      ui: (
        <RemoveConsoleClient
          passwordSignInDisabled={false}
          provider="google"
          revision={3n}
          tenantId="TENANT001"
        />
      ),
    });
  });
});
