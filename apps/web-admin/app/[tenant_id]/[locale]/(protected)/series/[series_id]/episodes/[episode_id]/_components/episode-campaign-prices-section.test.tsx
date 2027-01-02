// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import * as Toast from "@publira/ui-components/toast";
import { cleanup, render as renderBase, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminLocaleTestProvider } from "#components/admin-locale-test-provider";
import { expectConfirmedSubmission } from "#components/confirm-button.testing";
import type { ConfirmedAction } from "#components/confirm-button.testing";

import { EpisodeCampaignPricesSection } from "./episode-campaign-prices-section";

const target = {
  episodeId: "018f0e6a-3000-7000-8000-000000000001",
  episodePublicId: "EPISODE001",
  seriesPublicId: "SERIES001",
  tenantId: "TENANT001",
};

const render = (ui: ReactNode) =>
  renderBase(ui, {
    wrapper: ({ children }) => (
      <AdminLocaleTestProvider locale="en">
        <Toast.Provider>
          {children}
          <Toast.Stack aria-label="Action results">
            <Toast.Close aria-label="Close" />
          </Toast.Stack>
        </Toast.Provider>
      </AdminLocaleTestProvider>
    ),
  });

vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

vi.mock("#lib/get-messages", () => ({
  getMessages: () => Promise.resolve(bindMessages(sharedCatalog("en"), "en")),
}));

afterEach(() => {
  cleanup();
});

describe("EpisodeCampaignPricesSection", () => {
  // The Action refuses a campaign without either end, so the browser asks for
  // both before the form is sent, as it does for the price.
  it("asks for both ends of the campaign period", () => {
    render(
      <EpisodeCampaignPricesSection
        campaignPrices={[]}
        createAction={() => Promise.resolve(null)}
        currency="JPY"
        deleteAction={() => Promise.resolve(null)}
        episodePrice={100}
        locale="en"
        now={Temporal.Instant.from("2026-10-11T00:00:00Z")}
        target={target}
        timeZone="UTC"
      />
    );

    expect(screen.getByLabelText<HTMLInputElement>(/^Starts/u).required).toBe(
      true
    );
    expect(screen.getByLabelText<HTMLInputElement>(/^Ends/u).required).toBe(
      true
    );
  });

  it("deletes a campaign price only once it is confirmed", async () => {
    const remove = vi.fn<ConfirmedAction>();

    await expectConfirmedSubmission({
      action: remove,
      confirm: "Delete",
      sends: {
        episode_id: target.episodeId,
        campaign_price_id: "018f0e6a-4000-7000-8000-000000000001",
        tenant_id: "TENANT001",
      },
      title: "Delete this campaign price?",
      trigger: "Delete",
      ui: (
        <EpisodeCampaignPricesSection
          campaignPrices={[
            {
              endsAt: "2026-10-12T00:00:00Z",
              episodeId: target.episodeId,
              episodePublicId: target.episodePublicId,
              episodeTitle: "Chapter One",
              id: "018f0e6a-4000-7000-8000-000000000001",
              price: 50,
              startsAt: "2026-10-10T00:00:00Z",
            },
          ]}
          createAction={() => Promise.resolve(null)}
          currency="JPY"
          deleteAction={remove}
          episodePrice={100}
          locale="en"
          now={Temporal.Instant.from("2026-10-11T00:00:00Z")}
          target={target}
          timeZone="UTC"
        />
      ),
    });
  });
});
