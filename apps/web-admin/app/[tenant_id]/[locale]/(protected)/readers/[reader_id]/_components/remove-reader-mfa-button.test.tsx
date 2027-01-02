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

import { RemoveReaderMfaButton } from "./remove-reader-mfa-button";

const remove = vi.fn<ConfirmedAction>();

vi.mock("../_lib/actions", () => ({
  resetReaderMfaAction: (previousState: ActionForm.State, formData: FormData) =>
    remove(previousState, formData),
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

afterEach(cleanup);

describe("RemoveReaderMfaButton", () => {
  it("removes the reader's multi-factor authentication only once it is confirmed", async () => {
    await expectConfirmedSubmission({
      action: remove,
      confirm: "Remove",
      sends: {
        public_id: "READER001",
        reader_id: "01920000-0000-7000-8000-000000000001",
        tenant_id: "TENANT001",
      },
      title: "Remove Ada Lovelace's multi-factor authentication?",
      trigger: "Remove",
      ui: (
        <RemoveReaderMfaButton
          name="Ada Lovelace"
          publicId="READER001"
          readerId="01920000-0000-7000-8000-000000000001"
          tenantId="TENANT001"
        />
      ),
    });
  });
});
