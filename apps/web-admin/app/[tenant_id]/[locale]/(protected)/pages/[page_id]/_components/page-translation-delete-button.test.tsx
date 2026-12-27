// @vitest-environment jsdom

import { bindMessages, getLocaleLabel } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup } from "@testing-library/react";
import { afterEach, describe, it, vi } from "vitest";

import { expectConfirmedSubmission } from "#components/confirm-button.testing";

import type { PageFormState } from "../../page-types";
import { PageTranslationDeleteButton } from "./page-translation-delete-button";

const remove =
  vi.fn<
    (previousState: PageFormState, formData: FormData) => Promise<PageFormState>
  >();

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

describe("PageTranslationDeleteButton", () => {
  it("deletes the translation on screen only once it is confirmed", async () => {
    await expectConfirmedSubmission({
      action: remove,
      confirm: "Delete",
      sends: {
        page_id: "PAGE001",
        tenant_id: "TENANT001",
        translation_locale: "ko",
      },
      title: `Delete the ${getLocaleLabel("ko")} translation?`,
      trigger: "Delete this translation",
      ui: (
        <PageTranslationDeleteButton
          action={remove}
          pageId="PAGE001"
          tenantId="TENANT001"
          translationLocale="ko"
        />
      ),
    });
  });
});
