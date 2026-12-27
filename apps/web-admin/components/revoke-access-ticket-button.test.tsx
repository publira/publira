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

import { RevokeTicketButton } from "./revoke-access-ticket-button";

const revoke = vi.fn<ConfirmedAction>();

vi.mock("#lib/access-ticket-actions", () => ({
  revokeAccessTicketAction: (
    previousState: ActionForm.State,
    formData: FormData
  ) => revoke(previousState, formData),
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

describe("RevokeTicketButton", () => {
  it("revokes the ticket only once it is confirmed", async () => {
    await expectConfirmedSubmission({
      action: revoke,
      confirm: "Revoke",
      sends: {
        access_ticket_id: "TICKET001",
        tenant_id: "TENANT001",
      },
      title: "Revoke this ticket?",
      trigger: "Revoke",
      ui: <RevokeTicketButton tenantId="TENANT001" ticketId="TICKET001" />,
    });
  });
});
