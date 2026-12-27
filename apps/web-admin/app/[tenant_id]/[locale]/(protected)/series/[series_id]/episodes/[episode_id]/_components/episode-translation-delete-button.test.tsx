// @vitest-environment jsdom

import { bindMessages, getLocaleLabel } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup } from "@testing-library/react";
import { afterEach, describe, it, vi } from "vitest";

import { expectConfirmedSubmission } from "#components/confirm-button.testing";
import type { ConfirmedAction } from "#components/confirm-button.testing";

import { EpisodeTranslationDeleteButton } from "./episode-translation-delete-button";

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

describe("EpisodeTranslationDeleteButton", () => {
  it("deletes the translation on screen only once it is confirmed", async () => {
    await expectConfirmedSubmission({
      action: remove,
      confirm: "Delete",
      sends: {
        episode_id: "018f0e6a-3000-7000-8000-000000000001",
        episode_public_id: "EPISODE001",
        series_public_id: "SERIES001",
        tenant_id: "TENANT001",
        translation_locale: "ko",
      },
      title: `Delete the ${getLocaleLabel("ko")} title?`,
      trigger: "Delete this translation",
      ui: (
        <EpisodeTranslationDeleteButton
          action={remove}
          target={{
            episodeId: "018f0e6a-3000-7000-8000-000000000001",
            episodePublicId: "EPISODE001",
            seriesPublicId: "SERIES001",
            tenantId: "TENANT001",
          }}
          translationLocale="ko"
        />
      ),
    });
  });
});
