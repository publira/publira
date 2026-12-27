// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup } from "@testing-library/react";
import { afterEach, describe, it, vi } from "vitest";

import { expectConfirmedSubmission } from "#components/confirm-button.testing";
import type { ConfirmedAction } from "#components/confirm-button.testing";

import { EpisodeImageDeleteButton } from "./episode-image-delete-button";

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

vi.mock("next/navigation", () => ({
  useParams: () => ({ tenant_id: "TENANT001" }),
}));

afterEach(cleanup);

describe("EpisodeImageDeleteButton", () => {
  it("deletes the page of the episode only once it is confirmed", async () => {
    await expectConfirmedSubmission({
      action: remove,
      confirm: "Delete page",
      sends: {
        episode_id: "EPISODE001",
        image_id: "IMAGE001",
        tenant_id: "TENANT001",
      },
      title: "Delete page 3?",
      trigger: "Delete page 3",
      ui: (
        <EpisodeImageDeleteButton
          action={remove}
          episodeId="EPISODE001"
          imageId="IMAGE001"
          position={3}
        />
      ),
    });
  });
});
