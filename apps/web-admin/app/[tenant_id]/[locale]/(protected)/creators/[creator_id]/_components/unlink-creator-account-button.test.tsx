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

import { UnlinkCreatorAccountButton } from "./unlink-creator-account-button";

const unlink = vi.fn<ConfirmedAction>();

vi.mock("../../_lib/actions", () => ({
  unlinkCreatorAccountAction: (
    previousState: ActionForm.State,
    formData: FormData
  ) => unlink(previousState, formData),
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

describe("UnlinkCreatorAccountButton", () => {
  it("unlinks the reader only once it is confirmed", async () => {
    await expectConfirmedSubmission({
      action: unlink,
      confirm: "Unlink",
      sends: {
        creator_id: "01920000-0000-7000-8000-000000000002",
        creator_public_id: "CREATOR001",
        reader_id: "01920000-0000-7000-8000-000000000001",
        tenant_id: "TENANT001",
      },
      title: "Unlink Ada Lovelace?",
      trigger: "Unlink",
      ui: (
        <UnlinkCreatorAccountButton
          creatorId="01920000-0000-7000-8000-000000000002"
          creatorPublicId="CREATOR001"
          name="Ada Lovelace"
          readerId="01920000-0000-7000-8000-000000000001"
          tenantId="TENANT001"
        />
      ),
    });
  });
});
