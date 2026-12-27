// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup } from "@testing-library/react";
import { afterEach, describe, it, vi } from "vitest";

import { expectConfirmedSubmission } from "#components/confirm-button.testing";

import type { PageFormState } from "../page-types";
import { PagePublishForm } from "./page-publish-form";

const publish =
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

describe("PagePublishForm on a page readers agree to", () => {
  it.each([
    ["Publish and ask readers to agree", "1"],
    ["Publish without asking", "0"],
  ])("publishes only once %s is chosen", async (choice, requireAgreement) => {
    await expectConfirmedSubmission({
      action: publish,
      confirm: choice,
      sends: {
        page_id: "PAGE001",
        require_agreement: requireAgreement,
        tenant_id: "TENANT001",
        translation_locale: "en",
        version_id: "VERSION002",
      },
      title: "Publish v2",
      trigger: "Publish",
      ui: (
        <PagePublishForm
          asksReadersToAgree
          disabled={false}
          pageId="PAGE001"
          publishAction={publish}
          tenantId="TENANT001"
          translationLocale="en"
          version={{
            agreementRequiredAt: "",
            authorUserId: "",
            createdAt: "2030-01-01T00:00:00Z",
            id: "VERSION002",
            pageId: "PAGE001",
            publishAt: "",
            publishedAt: "",
            status: "draft",
            versionNumber: 2,
          }}
        />
      ),
    });
  });
});
