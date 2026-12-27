// @vitest-environment jsdom

import { bindMessages, getLocaleLabel } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup } from "@testing-library/react";
import { afterEach, describe, it, vi } from "vitest";

import { expectConfirmedSubmission } from "#components/confirm-button.testing";
import type { ConfirmedAction } from "#components/confirm-button.testing";

import { SeriesTranslationDeleteButton } from "./series-translation-delete-button";

const remove = vi.fn<ConfirmedAction>();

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

describe("SeriesTranslationDeleteButton", () => {
  it("deletes the translation on screen only once it is confirmed", async () => {
    await expectConfirmedSubmission({
      action: remove,
      confirm: "Delete",
      sends: {
        series_public_id: "SERIES001",
        tenant_id: "TENANT001",
        translation_locale: "ko",
      },
      title: `Delete the ${getLocaleLabel("ko")} title and synopsis?`,
      trigger: "Delete this translation",
      ui: (
        <SeriesTranslationDeleteButton
          action={remove}
          seriesPublicId="SERIES001"
          tenantId="TENANT001"
          translationLocale="ko"
        />
      ),
    });
  });
});
