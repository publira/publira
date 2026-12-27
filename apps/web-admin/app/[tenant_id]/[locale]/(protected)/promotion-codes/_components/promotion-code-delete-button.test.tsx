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

import { PromotionCodeDeleteButton } from "./promotion-code-delete-button";

const remove = vi.fn<ConfirmedAction>();

vi.mock("../_lib/actions", () => ({
  deletePromotionCodeAction: (
    previousState: ActionForm.State,
    formData: FormData
  ) => remove(previousState, formData),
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

describe("PromotionCodeDeleteButton", () => {
  it("deletes the code only once it is confirmed", async () => {
    await expectConfirmedSubmission({
      action: remove,
      confirm: "Delete the code",
      sends: {
        list_token: "PAGE2",
        promotion_code_id: "CODE001",
        tenant_id: "TENANT001",
      },
      title: "Delete SUMMER?",
      trigger: "Delete",
      ui: (
        <PromotionCodeDeleteButton
          code="SUMMER"
          codeId="CODE001"
          listToken="PAGE2"
          tenantId="TENANT001"
        />
      ),
    });
  });
});
