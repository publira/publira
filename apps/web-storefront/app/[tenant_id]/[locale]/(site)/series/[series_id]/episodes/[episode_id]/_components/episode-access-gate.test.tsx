// @vitest-environment jsdom

import type { MessageValues } from "@publira/i18n";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { EpisodeAccessGate } from "./episode-access-gate";

// `<Message>` resolves the locale through `next/root-params`, which only the
// Next.js compiler can provide. The key it was handed is what this file is
// about, so rendering the key itself keeps the assertions readable; the values
// ride beside it as text, out of the accessible name, for the tests that read
// them.
vi.mock("#components/locale-context", () => ({
  useLocale: () => "ja",
  useTenantDefaultLocale: () => "ja",
}));

vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: string;
    values?: MessageValues;
  }) => (
    <span
      data-values={JSON.stringify(
        Object.fromEntries(
          Object.entries(values ?? {}).map(([name, value]) => [
            name,
            String(value),
          ])
        )
      )}
    >
      {message}
    </span>
  ),
}));

vi.mock("#components/client-message", () => ({
  ClientMessage: ({ message }: { message: string }) => message,
  useClientMessages: () => (message: string) => message,
}));

vi.mock("#components/locale-field", () => ({
  LocaleField: () => null,
}));

afterEach(cleanup);

const ticketButton = () =>
  screen.queryByRole("button", {
    name: "storefront.episode.gate.wait_free_use",
  });

const buyButton = () =>
  screen.getByRole("button", { name: "storefront.episode.gate.purchase_for" });

const rentButton = () =>
  screen.getByRole("button", { name: "storefront.episode.gate.rent_for" });

const coinPayButton = () =>
  screen.queryByRole("button", { name: "storefront.episode.gate.coin_pay" });

const coinRentButton = () =>
  screen.queryByRole("button", { name: "storefront.episode.gate.coin_rent" });

const coinPackButton = () =>
  screen.queryByRole("button", {
    name: "storefront.episode.gate.coin_pack_buy",
  });

const purchaseButton = () =>
  screen.getByRole("button", { name: "storefront.episode.gate.purchase" });

/** The badge that says until when a campaign runs. */
const campaignEnd = () =>
  screen.queryByText("storefront.common.campaign_until");

/** The sale a checkout button's form sends. */
const kindOf = (button: HTMLElement) =>
  button.closest("form")?.querySelector<HTMLInputElement>('input[name="kind"]')
    ?.value;

/** The values the mocked `<Message>` was handed inside `button`. */
const valuesOf = (button: HTMLElement | null) => {
  if (!button) {
    throw new Error("the button is not on the gate");
  }

  return JSON.parse(
    button.querySelector<HTMLElement>("[data-values]")?.dataset.values ?? "{}"
  );
};

/** The payment provider a checkout button's form sends, if any. */
const providerOf = (button: HTMLElement) =>
  button
    .closest("form")
    ?.querySelector<HTMLInputElement>('input[name="provider"]')?.value;

const promotionCodeField = () =>
  screen.queryByRole("textbox", {
    name: "storefront.promotion_code.label",
  });

/** The promotion code a checkout button's form carries, if any. */
const codeOf = (button: HTMLElement) =>
  button
    .closest("form")
    ?.querySelector<HTMLInputElement>('input[name="promotionCode"]')?.value;

const props = {
  appPayments: { appStore: false, googlePlay: false },
  currency: "USD",
  episodeId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
  episodePublicId: "EPISODE_001",
  locale: "en" as const,
  paymentProviders: [],
  price: 499,
  purchaseSurface: "all" as const,
  rentalPeriodHours: 0,
  rentalPrice: 0,
  seriesPublicId: "SERIES_001",
  signedIn: true,
  subscribable: false,
  taxIncluded: false,
  tenantId: "TENANT_001",
  timeZone: "UTC",
};

const subscribeLink = () =>
  screen.queryByRole("link", { name: "storefront.episode.gate.subscribe" });

describe("EpisodeAccessGate", () => {
  it("Do not display purchase CTA if payment settings are disabled", () => {
    render(<EpisodeAccessGate {...props} acceptsPayments={false} />);

    expect(
      screen.queryByRole("button", {
        name: "storefront.episode.gate.purchase",
      })
    ).toBeNull();
    expect(
      screen.getByText(
        "storefront.episode.gate.signed_in_unpayable_description"
      )
    ).toBeDefined();
    expect(
      screen.getByRole("link", { name: "storefront.episode.to_series_detail" })
    ).toBeDefined();
  });

  describe("the heading", () => {
    it("Say the episode is closed to a reader signed in", () => {
      render(<EpisodeAccessGate {...props} acceptsPayments />);

      expect(
        screen.getByText("storefront.episode.gate.signed_in_title")
      ).toBeDefined();
    });

    it("Say the episode is paid to a guest", () => {
      render(<EpisodeAccessGate {...props} acceptsPayments signedIn={false} />);

      expect(
        screen.getByText("storefront.episode.gate.guest_title")
      ).toBeDefined();
    });

    it("Say the preview has ended after its pages, signed in or not, and keep the offers", () => {
      const { unmount } = render(
        <EpisodeAccessGate {...props} acceptsPayments previewEnded />
      );

      expect(
        screen.getByText("storefront.episode.gate.preview_ended_title")
      ).toBeDefined();
      expect(
        screen.queryByText("storefront.episode.gate.signed_in_title")
      ).toBeNull();
      expect(purchaseButton()).toBeDefined();

      unmount();
      render(
        <EpisodeAccessGate
          {...props}
          acceptsPayments
          previewEnded
          signedIn={false}
        />
      );

      expect(
        screen.getByText("storefront.episode.gate.preview_ended_title")
      ).toBeDefined();
      expect(
        screen.queryByText("storefront.episode.gate.guest_title")
      ).toBeNull();
      expect(
        screen.getByRole("link", { name: "storefront.episode.gate.login" })
      ).toBeDefined();
    });
  });

  it("Show purchase CTA if payment settings are enabled", () => {
    render(<EpisodeAccessGate {...props} acceptsPayments />);

    expect(
      screen.getByRole("button", { name: "storefront.episode.gate.purchase" })
    ).toBeDefined();
  });

  describe("a plan that opens the episode", () => {
    it("is offered beside the purchase as a link to the plan page", () => {
      render(<EpisodeAccessGate {...props} acceptsPayments subscribable />);

      expect(subscribeLink()?.getAttribute("href")).toBe("/plans");
      expect(
        screen.getByRole("button", { name: "storefront.episode.gate.purchase" })
      ).toBeDefined();
    });

    it("is offered to a guest beside signing in", () => {
      render(
        <EpisodeAccessGate
          {...props}
          acceptsPayments
          signedIn={false}
          subscribable
        />
      );

      expect(subscribeLink()?.getAttribute("href")).toBe("/plans");
      expect(
        screen.getByRole("link", { name: "storefront.episode.gate.login" })
      ).toBeDefined();
    });

    it("is not offered where no plan opens the episode", () => {
      render(<EpisodeAccessGate {...props} acceptsPayments />);

      expect(subscribeLink()).toBeNull();
    });
  });

  describe("an episode sold in the app alone", () => {
    const appOnly = {
      ...props,
      acceptsPayments: true,
      appPayments: { appStore: true, googlePlay: true },
      appStoreUrl: "https://apps.apple.com/app/id123",
      googlePlayUrl: "https://play.google.com/store/apps/details?id=test",
      purchaseSurface: "app" as const,
    };

    it("Offer each store the tenant lists instead of the checkout", () => {
      render(<EpisodeAccessGate {...appOnly} />);

      expect(
        screen.queryByRole("button", {
          name: "storefront.episode.gate.purchase",
        })
      ).toBeNull();
      expect(
        screen.getByText(
          "storefront.episode.gate.signed_in_app_only_description"
        )
      ).toBeDefined();
      expect(
        screen
          .getByRole("link", { name: "storefront.episode.gate.app_store" })
          .getAttribute("href")
      ).toBe("https://apps.apple.com/app/id123");
      expect(
        screen
          .getByRole("link", { name: "storefront.episode.gate.google_play" })
          .getAttribute("href")
      ).toBe("https://play.google.com/store/apps/details?id=test");
    });

    it("Show a QR code for each store only on a screen wide enough to scan it from", () => {
      const { container } = render(<EpisodeAccessGate {...appOnly} />);

      const codes = [...container.querySelectorAll("svg")];
      expect(codes).toHaveLength(2);

      for (const code of codes) {
        expect(code.classList.contains("hidden")).toBe(true);
        expect(code.classList.contains("md:block")).toBe(true);
      }
    });

    it("Draw the badge the tenant uploaded for a store, keeping its name as the link's", () => {
      render(
        <EpisodeAccessGate
          {...appOnly}
          appStoreBadge={{
            contentType: "image/png",
            fileSizeBytes: 1024n,
            height: 40,
            label: "original",
            url: "/images/tenants/media-1/app_store_badge",
            variantType: "app_store_badge",
            width: 120,
          }}
        />
      );

      const appStore = screen.getByRole("link", {
        name: "storefront.episode.gate.app_store",
      });

      const badge = appStore.querySelector("img");
      expect(appStore.getAttribute("href")).toBe(
        "https://apps.apple.com/app/id123"
      );
      expect(badge?.getAttribute("alt")).toBe("");
      expect(badge?.getAttribute("width")).toBe("120");
      expect(badge?.getAttribute("height")).toBe("40");
      expect(decodeURIComponent(badge?.getAttribute("src") ?? "")).toContain(
        "/images/tenants/media-1/app_store_badge"
      );

      const googlePlay = screen.getByRole("link", {
        name: "storefront.episode.gate.google_play",
      });

      expect(googlePlay.querySelector("img")).toBeNull();
      expect(googlePlay.textContent).toBe(
        "storefront.episode.gate.google_play"
      );
    });

    it("Read each store's name as a text link while no badge is uploaded", () => {
      render(<EpisodeAccessGate {...appOnly} />);

      for (const name of [
        "storefront.episode.gate.app_store",
        "storefront.episode.gate.google_play",
      ]) {
        const link = screen.getByRole("link", { name });
        expect(link.querySelector("img")).toBeNull();
        expect(link.textContent).toBe(name);
      }
    });

    it("Leave out a store the app is not listed in", () => {
      render(<EpisodeAccessGate {...appOnly} googlePlayUrl={undefined} />);

      expect(
        screen.getByRole("link", { name: "storefront.episode.gate.app_store" })
      ).toBeDefined();
      expect(
        screen.queryByRole("link", {
          name: "storefront.episode.gate.google_play",
        })
      ).toBeNull();
    });

    it("Still say where the episode is sold when no store is listed", () => {
      render(
        <EpisodeAccessGate
          {...appOnly}
          appStoreUrl={undefined}
          googlePlayUrl={undefined}
        />
      );

      expect(
        screen.queryByRole("button", {
          name: "storefront.episode.gate.purchase",
        })
      ).toBeNull();
      expect(
        screen.getByText(
          "storefront.episode.gate.signed_in_app_only_description"
        )
      ).toBeDefined();
      expect(
        screen.queryByRole("link", {
          name: "storefront.episode.gate.app_store",
        })
      ).toBeNull();
      expect(
        screen.queryByRole("link", {
          name: "storefront.episode.gate.google_play",
        })
      ).toBeNull();
    });

    it("Keep the sign-in link for a guest who may have bought it in the app", () => {
      render(<EpisodeAccessGate {...appOnly} signedIn={false} />);

      expect(
        screen.getByText("storefront.episode.gate.guest_app_only_description")
      ).toBeDefined();
      expect(
        screen.getByRole("link", { name: "storefront.episode.gate.login" })
      ).toBeDefined();
      expect(
        screen.getByRole("link", { name: "storefront.episode.gate.app_store" })
      ).toBeDefined();
    });

    it("Point to the app that sells through the stores without a web payment provider", () => {
      render(<EpisodeAccessGate {...appOnly} acceptsPayments={false} />);

      expect(
        screen.getByText(
          "storefront.episode.gate.signed_in_app_only_description"
        )
      ).toBeDefined();
      expect(
        screen.getByRole("link", { name: "storefront.episode.gate.app_store" })
      ).toBeDefined();
      expect(
        screen.getByRole("link", {
          name: "storefront.episode.gate.google_play",
        })
      ).toBeDefined();
    });

    it("Leave out a store whose app cannot sell it", () => {
      render(
        <EpisodeAccessGate
          {...appOnly}
          acceptsPayments={false}
          appPayments={{ appStore: true, googlePlay: false }}
        />
      );

      expect(
        screen.getByText(
          "storefront.episode.gate.signed_in_app_only_description"
        )
      ).toBeDefined();
      expect(
        screen.getByRole("link", { name: "storefront.episode.gate.app_store" })
      ).toBeDefined();
      expect(
        screen.queryByRole("link", {
          name: "storefront.episode.gate.google_play",
        })
      ).toBeNull();
    });

    it("Say the site cannot take purchases when neither the site nor the app can sell it", () => {
      render(
        <EpisodeAccessGate
          {...appOnly}
          acceptsPayments={false}
          appPayments={{ appStore: false, googlePlay: false }}
        />
      );

      expect(
        screen.getByText(
          "storefront.episode.gate.signed_in_unpayable_description"
        )
      ).toBeDefined();
      expect(
        screen.queryByRole("link", {
          name: "storefront.episode.gate.app_store",
        })
      ).toBeNull();
    });

    it("Offer no checkout while the app cannot sell it, even where the site takes payments", () => {
      render(
        <EpisodeAccessGate
          {...appOnly}
          appPayments={{ appStore: false, googlePlay: false }}
        />
      );

      expect(
        screen.queryByRole("button", {
          name: "storefront.episode.gate.purchase",
        })
      ).toBeNull();
      expect(
        screen.getByText(
          "storefront.episode.gate.signed_in_unpayable_description"
        )
      ).toBeDefined();
      expect(
        screen.queryByRole("link", {
          name: "storefront.episode.gate.app_store",
        })
      ).toBeNull();
    });
  });

  describe("an episode sold on both while only the app can sell it", () => {
    const appSells = {
      ...props,
      acceptsPayments: false,
      appPayments: { appStore: true, googlePlay: false },
      appStoreUrl: "https://apps.apple.com/app/id123",
      googlePlayUrl: "https://play.google.com/store/apps/details?id=test",
    };

    it("Point to the app that sells it instead of saying nobody can", () => {
      render(<EpisodeAccessGate {...appSells} />);

      expect(
        screen.getByText(
          "storefront.episode.gate.signed_in_app_only_description"
        )
      ).toBeDefined();
      expect(
        screen.getByRole("link", { name: "storefront.episode.gate.app_store" })
      ).toBeDefined();
      expect(
        screen.queryByRole("link", {
          name: "storefront.episode.gate.google_play",
        })
      ).toBeNull();
      expect(
        screen.queryByRole("button", {
          name: "storefront.episode.gate.purchase",
        })
      ).toBeNull();
    });

    it("Offer the checkout instead once the site takes payments", () => {
      render(<EpisodeAccessGate {...appSells} acceptsPayments />);

      expect(
        screen.getByRole("button", { name: "storefront.episode.gate.purchase" })
      ).toBeDefined();
      expect(
        screen.queryByRole("link", {
          name: "storefront.episode.gate.app_store",
        })
      ).toBeNull();
    });
  });

  describe("an episode that is also rented", () => {
    const rented = {
      ...props,
      acceptsPayments: true,
      rentalPeriodHours: 48,
      rentalPrice: 199,
    };

    it("Offer the rental and the permanent copy, each sending its own kind", () => {
      render(<EpisodeAccessGate {...rented} />);

      expect(kindOf(buyButton())).toBe("purchase");
      expect(kindOf(rentButton())).toBe("rental");
      expect(
        screen.queryByRole("button", {
          name: "storefront.episode.gate.purchase",
        })
      ).toBeNull();
    });

    it("Name each sale's price and the rental's period", () => {
      render(<EpisodeAccessGate {...rented} />);

      expect(valuesOf(buyButton())).toEqual({ price: "$4.99" });
      expect(valuesOf(rentButton())).toEqual({
        period: "48 hours",
        price: "$1.99",
      });
    });

    it("Say each sale's price includes tax while the tenant states a rate", () => {
      render(<EpisodeAccessGate {...rented} taxIncluded />);

      const buy = screen.getByRole("button", {
        name: "storefront.episode.gate.purchase_for_tax_included",
      });

      const rent = screen.getByRole("button", {
        name: "storefront.episode.gate.rent_for_tax_included",
      });

      expect(kindOf(buy)).toBe("purchase");
      expect(valuesOf(buy)).toEqual({ price: "$4.99" });
      expect(kindOf(rent)).toBe("rental");
      expect(valuesOf(rent)).toEqual({ period: "48 hours", price: "$1.99" });
    });

    it("Keep the Shu on the permanent copy, and give it to a ready ticket", () => {
      const { rerender } = render(<EpisodeAccessGate {...rented} />);

      expect(buyButton().classList.contains("bg-secondary")).toBe(true);
      expect(rentButton().classList.contains("bg-secondary")).toBe(false);

      rerender(
        <EpisodeAccessGate
          {...rented}
          waitFree={{ accessHours: 72, kind: "ready" }}
        />
      );

      expect(ticketButton()?.classList.contains("bg-secondary")).toBe(true);
      expect(buyButton().classList.contains("bg-secondary")).toBe(false);
      expect(rentButton().classList.contains("bg-secondary")).toBe(false);
    });

    it("Sell the permanent copy alone while no currency can quote the prices", () => {
      render(<EpisodeAccessGate {...rented} currency={null} />);

      const button = screen.getByRole("button", {
        name: "storefront.episode.gate.purchase",
      });

      expect(kindOf(button)).toBe("purchase");
      expect(
        screen.queryByRole("button", {
          name: "storefront.episode.gate.rent_for",
        })
      ).toBeNull();
    });
  });

  describe("an episode under a campaign", () => {
    /** 23:59 on Sunday 11 October in UTC. */
    const campaign = { endsAt: "2026-10-11T23:59:00Z", price: 299 };
    const onCampaign = { ...props, acceptsPayments: true, campaign };

    it("Quote the campaign price over the actions, the regular one struck through, and until when", () => {
      const { container } = render(<EpisodeAccessGate {...onCampaign} />);

      expect(screen.getByText("$2.99")).toBeDefined();
      expect(container.querySelector("s")?.textContent).toContain("$4.99");
      const end = campaignEnd();
      expect(end?.closest("time")?.getAttribute("datetime")).toBe(
        campaign.endsAt
      );
      expect(JSON.parse(end?.dataset.values ?? "{}")).toEqual({
        date: "Sun, Oct 11, 11:59 PM",
      });
    });

    it("Say the campaign price includes tax while the tenant states a rate", () => {
      render(<EpisodeAccessGate {...onCampaign} taxIncluded />);

      expect(screen.getByText("storefront.common.tax_included")).toBeDefined();
      expect(
        valuesOf(
          screen.getByRole("button", {
            name: "storefront.episode.gate.purchase_for_tax_included",
          })
        )
      ).toEqual({ price: "$2.99" });
    });

    it("Name the campaign price on the button that buys the permanent copy", () => {
      render(<EpisodeAccessGate {...onCampaign} />);

      expect(kindOf(buyButton())).toBe("purchase");
      expect(valuesOf(buyButton())).toEqual({ price: "$2.99" });
      expect(
        screen.queryByRole("button", {
          name: "storefront.episode.gate.purchase",
        })
      ).toBeNull();
    });

    it("Leave the rental at its own price", () => {
      render(
        <EpisodeAccessGate
          {...onCampaign}
          rentalPeriodHours={48}
          rentalPrice={199}
        />
      );

      expect(valuesOf(buyButton())).toEqual({ price: "$2.99" });
      expect(valuesOf(rentButton())).toEqual({
        period: "48 hours",
        price: "$1.99",
      });
    });

    it("Quote it to a guest as well", () => {
      render(<EpisodeAccessGate {...onCampaign} signedIn={false} />);

      expect(campaignEnd()).not.toBeNull();
      expect(
        screen.getByRole("link", { name: "storefront.episode.gate.login" })
      ).toBeDefined();
    });

    it("Quote no price for an episode sold in the app, where the store sets it", () => {
      render(
        <EpisodeAccessGate
          {...onCampaign}
          appPayments={{ appStore: true, googlePlay: true }}
          appStoreUrl="https://apps.apple.com/app/id123"
          purchaseSurface="app"
        />
      );

      expect(campaignEnd()).toBeNull();
      expect(screen.queryByText("$2.99")).toBeNull();
    });

    it("Quote nothing and sell the permanent copy plainly while no currency can quote it", () => {
      render(<EpisodeAccessGate {...onCampaign} currency={null} />);

      expect(campaignEnd()).toBeNull();
      expect(
        screen.getByRole("button", { name: "storefront.episode.gate.purchase" })
      ).toBeDefined();
    });
  });

  it("Send the permanent copy as the one sale of an episode that is not rented", () => {
    render(<EpisodeAccessGate {...props} acceptsPayments />);

    expect(
      kindOf(
        screen.getByRole("button", { name: "storefront.episode.gate.purchase" })
      )
    ).toBe("purchase");
  });

  it("Offer the checkout for an episode sold on the web alone", () => {
    render(
      <EpisodeAccessGate {...props} acceptsPayments purchaseSurface="web" />
    );

    expect(
      screen.getByRole("button", { name: "storefront.episode.gate.purchase" })
    ).toBeDefined();
  });

  describe("the next free episode", () => {
    const nextFreeEpisode = {
      isFree: true,
      orderIndex: 4,
      price: 0,
      publicId: "EPISODE_004",
      purchaseSurface: "all" as const,
      title: "Episode 4",
    };

    it("Link to it beside the purchase, which stays the one filled action", () => {
      render(
        <EpisodeAccessGate
          {...props}
          acceptsPayments
          nextFreeEpisode={nextFreeEpisode}
        />
      );

      const link = screen.getByRole("link", {
        name: "storefront.episode.gate.next_free_episode",
      });

      expect(link.getAttribute("href")).toBe(
        "/series/SERIES_001/episodes/EPISODE_004"
      );
      expect(link.classList.contains("bg-secondary")).toBe(false);
      expect(
        screen
          .getByRole("button", { name: "storefront.episode.gate.purchase" })
          .classList.contains("bg-secondary")
      ).toBe(true);
    });

    it("Offer it to a guest as well", () => {
      render(
        <EpisodeAccessGate
          {...props}
          acceptsPayments
          nextFreeEpisode={nextFreeEpisode}
          signedIn={false}
        />
      );

      expect(
        screen.getByRole("link", {
          name: "storefront.episode.gate.next_free_episode",
        })
      ).toBeDefined();
    });

    it("Leave the link out when no later episode is free", () => {
      render(<EpisodeAccessGate {...props} acceptsPayments />);

      expect(
        screen.queryByRole("link", {
          name: "storefront.episode.gate.next_free_episode",
        })
      ).toBeNull();
    });
  });

  describe("wait-for-free", () => {
    it("Offer a ready ticket as the Shu, ahead of the purchase", () => {
      render(
        <EpisodeAccessGate
          {...props}
          acceptsPayments
          waitFree={{ accessHours: 72, kind: "ready" }}
        />
      );

      expect(
        screen.getByText("storefront.episode.gate.wait_free_ready")
      ).toBeDefined();
      expect(ticketButton()?.classList.contains("bg-secondary")).toBe(true);
      expect(
        screen
          .getByRole("button", { name: "storefront.episode.gate.purchase" })
          .classList.contains("bg-secondary")
      ).toBe(false);
      const form = ticketButton()?.closest("form");
      expect(
        form?.querySelector<HTMLInputElement>('input[name="episodeId"]')?.value
      ).toBe(props.episodeId);
    });

    it("Head the gate with a ready ticket instead of saying the episode is closed", () => {
      render(
        <EpisodeAccessGate
          {...props}
          acceptsPayments
          waitFree={{ accessHours: 72, kind: "ready" }}
        />
      );

      expect(
        screen.getByText("storefront.episode.gate.wait_free_ready_title")
      ).toBeDefined();
      expect(
        screen.queryByText("storefront.episode.gate.signed_in_title")
      ).toBeNull();
      expect(
        screen.queryByText(
          "storefront.episode.gate.signed_in_payable_description"
        )
      ).toBeNull();
    });

    it("Say when a recharging ticket is ready before why the episode is closed", () => {
      render(
        <EpisodeAccessGate
          {...props}
          acceptsPayments
          waitFree={{
            accessHours: 72,
            kind: "recharging",
            nextAvailableAt: Temporal.Now.instant()
              .add({ hours: 5 })
              .toString(),
          }}
        />
      );

      const text = document.body.textContent;

      expect(
        text.indexOf("storefront.episode.gate.wait_free_recharging_in")
      ).toBeLessThan(
        text.indexOf("storefront.episode.gate.signed_in_payable_description")
      );
      expect(
        screen.getByText("storefront.episode.gate.signed_in_title")
      ).toBeDefined();
    });

    it("Count down to a ticket that is still recharging", () => {
      render(
        <EpisodeAccessGate
          {...props}
          acceptsPayments
          waitFree={{
            accessHours: 72,
            kind: "recharging",
            nextAvailableAt: Temporal.Now.instant()
              .add({ hours: 5 })
              .toString(),
          }}
        />
      );

      expect(
        screen.getByText("storefront.episode.gate.wait_free_recharging_in")
      ).toBeDefined();
      expect(ticketButton()).toBeNull();
      expect(
        screen
          .getByRole("button", { name: "storefront.episode.gate.purchase" })
          .classList.contains("bg-secondary")
      ).toBe(true);
    });

    it("Offer a recharged ticket without taking the Shu from the purchase", () => {
      render(
        <EpisodeAccessGate
          {...props}
          acceptsPayments
          waitFree={{
            accessHours: 72,
            kind: "recharging",
            nextAvailableAt: Temporal.Now.instant()
              .subtract({ minutes: 1 })
              .toString(),
          }}
        />
      );

      expect(ticketButton()?.classList.contains("bg-secondary")).toBe(false);
      expect(
        screen
          .getByRole("button", { name: "storefront.episode.gate.purchase" })
          .classList.contains("bg-secondary")
      ).toBe(true);
    });

    it("Say a ticket cannot open one of the newest episodes", () => {
      render(
        <EpisodeAccessGate
          {...props}
          acceptsPayments
          waitFree={{ kind: "excluded" }}
        />
      );

      expect(
        screen.getByText("storefront.episode.gate.wait_free_excluded")
      ).toBeDefined();
      expect(ticketButton()).toBeNull();
    });

    it("Tell a guest that signing in brings a ticket", () => {
      render(
        <EpisodeAccessGate
          {...props}
          acceptsPayments
          signedIn={false}
          waitFree={{ kind: "guest" }}
        />
      );

      expect(
        screen.getByText("storefront.episode.gate.wait_free_guest")
      ).toBeDefined();
      expect(ticketButton()).toBeNull();
      expect(
        screen
          .getByRole("link", { name: "storefront.episode.gate.login" })
          .classList.contains("bg-secondary")
      ).toBe(true);
    });

    it("Report a ticket state that could not be read", () => {
      render(
        <EpisodeAccessGate
          {...props}
          acceptsPayments
          waitFree={{ kind: "unavailable", message: "Could not connect." }}
        />
      );

      expect(screen.getByRole("status").textContent).toBe("Could not connect.");
      expect(ticketButton()).toBeNull();
    });
  });

  describe("the tenant's coins", () => {
    const coinOffer = {
      balance: 300n,
      coinName: "Points",
      disclosures: {
        contact: "support@example.com",
        issuerName: "Example Inc.",
        notice: "",
        termsUrl: "https://example.com/terms",
      },
      expiryDays: 180,
      idempotencyKey: "payment-key",
      kind: "offer" as const,
      needed: 0n,
      packsOnSale: true,
      price: 300,
      rentable: false,
      rentalPrice: 0,
    };

    it("Offer the payment with the coins the reader holds, as the Shu beside the purchase", () => {
      render(
        <EpisodeAccessGate {...props} acceptsPayments coinOffer={coinOffer} />
      );

      const button = coinPayButton();
      expect(button?.classList.contains("bg-secondary")).toBe(true);
      expect(valuesOf(button)).toEqual({
        coin_name: "Points",
        count: "300",
      });
      const form = button?.closest("form");
      expect(
        form?.querySelector<HTMLInputElement>('input[name="coins"]')?.value
      ).toBe("300");
      expect(
        form?.querySelector<HTMLInputElement>('input[name="idempotencyKey"]')
          ?.value
      ).toBe("payment-key");
      expect(purchaseButton().classList.contains("bg-secondary")).toBe(false);
      expect(coinPackButton()).toBeNull();
      expect(
        screen.getByText("storefront.episode.gate.coin_balance")
      ).toBeDefined();
    });

    it("Offer the pack that covers the shortfall, with its expiry and the tenant's disclosures", () => {
      render(
        <EpisodeAccessGate
          {...props}
          acceptsPayments
          coinOffer={{
            ...coinOffer,
            balance: 100n,
            needed: 200n,
            pack: {
              bonusCoins: 100,
              coins: 500,
              currency: "JPY",
              id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
              price: 500,
              publicId: "PACK600",
            },
          }}
        />
      );

      expect(coinPayButton()).toBeNull();
      const button = coinPackButton();
      expect(valuesOf(button)).toMatchObject({
        bonus: "100",
        coin_name: "Points",
        count: "600",
      });
      const form = button?.closest("form");
      expect(
        form?.querySelector<HTMLInputElement>('input[name="episodeId"]')?.value
      ).toBe(props.episodeId);
      expect(purchaseButton().classList.contains("bg-secondary")).toBe(true);
      expect(screen.getByText("storefront.coins.pack_expiry")).toBeDefined();
      expect(screen.getByText("Example Inc.")).toBeDefined();
      expect(
        screen
          .getByRole("link", { name: "storefront.coins.terms_link" })
          .getAttribute("href")
      ).toBe("https://example.com/terms");
    });

    it("Offer the rental as the Shu when the coins cover it alone", () => {
      render(
        <EpisodeAccessGate
          {...props}
          acceptsPayments
          coinOffer={{
            ...coinOffer,
            balance: 120n,
            needed: 180n,
            rentable: true,
            rentalPrice: 100,
          }}
          rentalPeriodHours={48}
        />
      );

      const button = coinRentButton();
      expect(button?.classList.contains("bg-secondary")).toBe(true);
      expect(valuesOf(button)).toEqual({
        coin_name: "Points",
        count: "100",
        period: "48 hours",
      });
      expect(coinPayButton()).toBeNull();
      expect(purchaseButton().classList.contains("bg-secondary")).toBe(false);
    });

    it("Keep the Shu on the purchase when no rental is offered for coins", () => {
      render(
        <EpisodeAccessGate
          {...props}
          acceptsPayments
          coinOffer={{
            ...coinOffer,
            balance: 120n,
            needed: 180n,
            rentalPrice: 100,
          }}
        />
      );

      expect(coinRentButton()).toBeNull();
      expect(purchaseButton().classList.contains("bg-secondary")).toBe(true);
    });

    it("Send the reader to every pack when none on sale is large enough", () => {
      render(
        <EpisodeAccessGate
          {...props}
          acceptsPayments
          coinOffer={{ ...coinOffer, balance: 0n, needed: 3000n }}
        />
      );

      expect(coinPackButton()).toBeNull();
      expect(
        screen
          .getByRole("link", { name: "storefront.episode.gate.coin_packs" })
          .getAttribute("href")
      ).toBe("/my/coins");
    });

    it("Keep the gate as it was where nothing is offered for coins", () => {
      render(<EpisodeAccessGate {...props} acceptsPayments />);

      expect(coinPayButton()).toBeNull();
      expect(coinPackButton()).toBeNull();
      expect(
        screen.queryByText("storefront.episode.gate.coin_balance")
      ).toBeNull();
      expect(purchaseButton().classList.contains("bg-secondary")).toBe(true);
    });

    it("Leave the Shu with a ready ticket", () => {
      render(
        <EpisodeAccessGate
          {...props}
          acceptsPayments
          coinOffer={coinOffer}
          waitFree={{ accessHours: 72, kind: "ready" }}
        />
      );

      expect(ticketButton()?.classList.contains("bg-secondary")).toBe(true);
      expect(coinPayButton()?.classList.contains("bg-secondary")).toBe(false);
    });
  });

  describe("a promotion code", () => {
    const sellable = {
      ...props,
      acceptsPayments: true,
      rentalPeriodHours: 48,
      rentalPrice: 199,
    };

    it("Is not offered on a tenant that holds no code a reader could enter", () => {
      render(<EpisodeAccessGate {...sellable} />);

      expect(promotionCodeField()).toBeNull();
    });

    it("Is not offered to a guest, who has no checkout to rewrite", () => {
      render(
        <EpisodeAccessGate
          {...sellable}
          promotionCode={{ kind: "none" }}
          signedIn={false}
        />
      );

      expect(promotionCodeField()).toBeNull();
    });

    it("Is offered under the checkout buttons, folded away until used", () => {
      render(
        <EpisodeAccessGate {...sellable} promotionCode={{ kind: "none" }} />
      );

      expect(promotionCodeField()).not.toBeNull();
      expect(promotionCodeField()?.closest("details")?.open).toBe(false);
      expect(codeOf(buyButton())).toBeUndefined();
    });

    it("Rewrite the price of each sale it applies to and carry it into that checkout", () => {
      render(
        <EpisodeAccessGate
          {...sellable}
          promotionCode={{
            code: "SPRING10",
            kind: "applied",
            quotes: { purchase: { listPrice: 499, price: 399 } },
          }}
        />
      );

      const discounted = screen.getByRole("button", {
        name: /storefront\.episode\.gate\.purchase_for.*\$4\.99/u,
      });

      expect(discounted.querySelector("s")?.textContent).toContain("$4.99");
      expect(codeOf(discounted)).toBe("SPRING10");
      expect(codeOf(rentButton())).toBeUndefined();
      expect(valuesOf(rentButton())).toEqual({
        period: "48 hours",
        price: "$1.99",
      });
      expect(
        screen.getByText("storefront.promotion_code.applied")
      ).toBeDefined();
      expect(promotionCodeField()?.closest("details")?.open).toBe(true);
    });

    it("Say the discounted price includes tax where the tenant states a rate", () => {
      render(
        <EpisodeAccessGate
          {...sellable}
          promotionCode={{
            code: "SPRING10",
            kind: "applied",
            quotes: {
              purchase: { listPrice: 499, price: 399 },
              rental: { listPrice: 199, price: 159 },
            },
          }}
          taxIncluded
        />
      );

      expect(
        screen.getByRole("button", {
          name: /^storefront\.episode\.gate\.purchase_for_tax_included/u,
        })
      ).toBeDefined();
      expect(
        screen.getByRole("button", {
          name: /^storefront\.episode\.gate\.rent_for_tax_included/u,
        })
      ).toBeDefined();
    });

    it("Say why a code was refused and leave the prices as they were", () => {
      render(
        <EpisodeAccessGate
          {...sellable}
          promotionCode={{ code: "NOPE", kind: "refused", reason: "expired" }}
        />
      );

      expect(
        screen.getByText("storefront.promotion_code.errors.expired")
      ).toBeDefined();
      expect(valuesOf(buyButton())).toEqual({ price: "$4.99" });
      expect(codeOf(buyButton())).toBeUndefined();
      expect(promotionCodeField()?.closest("details")?.open).toBe(true);
    });
  });

  describe("the payment provider", () => {
    const providers = [
      { displayName: "Stripe", id: "stripe", subscriptions: true },
      { displayName: "PAY.JP", id: "payjp", subscriptions: false },
    ];

    it("Let a signed-in reader choose between the tenant's providers, and send the purchase through the one chosen", () => {
      render(
        <EpisodeAccessGate
          {...props}
          acceptsPayments
          paymentProviders={providers}
        />
      );

      expect(screen.getByRole("radio", { name: "Stripe" })).toBeDefined();
      expect(screen.getByRole("radio", { name: "PAY.JP" })).toBeDefined();
      expect(providerOf(purchaseButton())).toBe("stripe");
    });

    it("Keep the one-step button on a tenant with one provider", () => {
      render(
        <EpisodeAccessGate
          {...props}
          acceptsPayments
          paymentProviders={providers.slice(0, 1)}
        />
      );

      expect(screen.queryByRole("radio")).toBeNull();
      expect(providerOf(purchaseButton())).toBeUndefined();
    });

    it("Ask a guest nothing about the provider", () => {
      render(
        <EpisodeAccessGate
          {...props}
          acceptsPayments
          paymentProviders={providers}
          signedIn={false}
        />
      );

      expect(screen.queryByRole("radio")).toBeNull();
    });
  });
});
