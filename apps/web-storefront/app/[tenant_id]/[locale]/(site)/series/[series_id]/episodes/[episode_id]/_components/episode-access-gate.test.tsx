// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EpisodeAccessGate } from "./episode-access-gate";

vi.mock("#components/locale-context", () => ({
  useLocale: () => "en",
  useTenantDefaultLocale: () => "en",
}));

// `<Message>` resolves the locale through `next/root-params`, which only the
// Next.js compiler can provide. The catalog is the real one, so the assertions
// stay on the copy a reader actually sees.
vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

vi.mock("#components/client-message", () => ({
  ClientMessage: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
  useClientMessages: () => bindMessages(sharedCatalog("en"), "en"),
}));

vi.mock("#components/locale-field", () => ({
  LocaleField: () => null,
}));

const NOW = Temporal.Instant.from("2026-10-05T12:00:00Z");

beforeEach(() => {
  vi.spyOn(Temporal.Now, "instant").mockReturnValue(NOW);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const ticketButton = () =>
  screen.queryByRole("button", {
    name: "Read free with a ticket",
  });

const buyButton = (price: string) =>
  screen.getByRole("button", { name: `Buy for ${price}` });

const rentButton = () =>
  screen.getByRole("button", { name: "Rent for 48 hours ($1.99)" });

const coinPayButton = () => screen.queryByRole("button", { name: /^Pay \d/u });

const coinRentButton = () =>
  screen.queryByRole("button", { name: /^Rent for .* Points\)$/u });

const coinPackButton = () =>
  screen.queryByRole("button", {
    name: /^Buy \d+ Points/u,
  });

const purchaseButton = () => buyButton("$4.99");

/** Every button that buys the permanent copy, whatever it says. */
const anyPurchaseButton = () =>
  screen.queryByRole("button", { name: /^Buy (?:for|this)\b/u });

const PAYABLE_REASON =
  "This episode can be read once you buy it. If you have already bought it, check whether you are signed in with a different account.";

const GUEST_PAYABLE_REASON =
  "This episode can be read once you sign in and buy it. If you have already bought it, sign in with the account you bought it with.";

const EXCLUDED_REASON =
  "This is one of the newest episodes, which a free ticket cannot open.";

/** The badge that says until when a campaign runs. */
const campaignEnd = () => screen.queryByText(/^Sale until/u);

/** The sale a checkout button's form sends. */
const kindOf = (button: HTMLElement) =>
  button.closest("form")?.querySelector<HTMLInputElement>('input[name="kind"]')
    ?.value;

/** The payment provider a checkout button's form sends, if any. */
const providerOf = (button: HTMLElement) =>
  button
    .closest("form")
    ?.querySelector<HTMLInputElement>('input[name="provider"]')?.value;

const promotionCodeField = () =>
  screen.queryByRole("textbox", {
    name: "Promotion code",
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

const plansLink = () => screen.queryByRole("link", { name: "See plans" });

describe("EpisodeAccessGate", () => {
  it("offers no purchase while the site takes no payments", () => {
    render(<EpisodeAccessGate {...props} acceptsPayments={false} />);

    expect(anyPurchaseButton()).toBeNull();
    expect(
      screen.getByText(
        "This site cannot take purchases at the moment. Check whether your ticket has expired or has not been granted yet."
      )
    ).toBeDefined();
    expect(screen.getByRole("link", { name: "Open the series" })).toBeDefined();
  });

  describe("the heading", () => {
    it("says the episode is paid and can be read once bought to a reader signed in", () => {
      render(<EpisodeAccessGate {...props} acceptsPayments />);

      expect(screen.getByText("This episode is paid")).toBeDefined();
      expect(screen.queryByText("You cannot read this episode")).toBeNull();
      expect(screen.getByText(PAYABLE_REASON)).toBeDefined();
      expect(document.body.textContent).not.toMatch(/ticket/iu);
    });

    it("says the same to a guest, without naming an administrator or a ticket", () => {
      render(<EpisodeAccessGate {...props} acceptsPayments signedIn={false} />);

      expect(screen.getByText("This episode is paid")).toBeDefined();
      expect(screen.getByText(GUEST_PAYABLE_REASON)).toBeDefined();
      expect(document.body.textContent).not.toMatch(/administrator|ticket/iu);
    });

    it("says the episode is closed to a reader signed in where the site cannot sell it", () => {
      render(<EpisodeAccessGate {...props} acceptsPayments={false} />);

      expect(screen.getByText("You cannot read this episode")).toBeDefined();
      expect(screen.queryByText("This episode is paid")).toBeNull();
    });

    it("says the preview has ended after its pages, signed in or not, and keeps the offers", () => {
      const { unmount } = render(
        <EpisodeAccessGate {...props} acceptsPayments previewEnded />
      );

      expect(screen.getByText("The preview ends here")).toBeDefined();
      expect(screen.queryByText("This episode is paid")).toBeNull();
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

      expect(screen.getByText("The preview ends here")).toBeDefined();
      expect(screen.queryByText("This episode is paid")).toBeNull();
      expect(
        screen.getByRole("link", { name: "Sign in to read" })
      ).toBeDefined();
    });
  });

  it("offers the purchase, naming its price, while the site takes payments", () => {
    render(<EpisodeAccessGate {...props} acceptsPayments />);

    expect(screen.getByRole("button", { name: "Buy for $4.99" })).toBeDefined();
  });

  it("says the price includes tax while the tenant states a rate", () => {
    render(<EpisodeAccessGate {...props} acceptsPayments taxIncluded />);

    expect(
      screen.getByRole("button", { name: "Buy for $4.99 incl. tax" })
    ).toBeDefined();
  });

  it("names no price on the purchase while the currency is unknown", () => {
    render(<EpisodeAccessGate {...props} acceptsPayments currency={null} />);

    expect(
      screen.getByRole("button", { name: "Buy this episode" })
    ).toBeDefined();
  });

  describe("a plan that opens the episode", () => {
    it("is offered beside the purchase as a link to the plan page", () => {
      render(<EpisodeAccessGate {...props} acceptsPayments subscribable />);

      expect(plansLink()?.getAttribute("href")).toBe("/plans");
      expect(purchaseButton()).toBeDefined();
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

      expect(plansLink()?.getAttribute("href")).toBe("/plans");
      expect(
        screen.getByRole("link", { name: "Sign in to read" })
      ).toBeDefined();
    });

    it("is not offered where no plan opens the episode", () => {
      render(<EpisodeAccessGate {...props} acceptsPayments />);

      expect(plansLink()).toBeNull();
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

    it("offers each store the tenant lists instead of the checkout", () => {
      render(<EpisodeAccessGate {...appOnly} />);

      expect(anyPurchaseButton()).toBeNull();
      expect(
        screen.getByText(
          "This episode is sold in the app. Buy it there with this account, and it opens here as well."
        )
      ).toBeDefined();
      expect(
        screen.getByRole("link", { name: "App Store" }).getAttribute("href")
      ).toBe("https://apps.apple.com/app/id123");
      expect(
        screen.getByRole("link", { name: "Google Play" }).getAttribute("href")
      ).toBe("https://play.google.com/store/apps/details?id=test");
    });

    it("shows a QR code for each store only on a screen wide enough to scan it from", () => {
      const { container } = render(<EpisodeAccessGate {...appOnly} />);

      const codes = [...container.querySelectorAll("svg")];
      expect(codes).toHaveLength(2);

      // jsdom applies no breakpoint, so the width a code appears from is only
      // visible here as the classes that declare it.
      for (const code of codes) {
        expect(code.classList.contains("hidden")).toBe(true);
        expect(code.classList.contains("md:block")).toBe(true);
      }
    });

    it("draws the badge the tenant uploaded for a store, keeping its name as the link's", () => {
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
        name: "App Store",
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
        name: "Google Play",
      });

      expect(googlePlay.querySelector("img")).toBeNull();
      expect(googlePlay.textContent).toBe("Google Play");
    });

    it("reads each store's name as a text link while no badge is uploaded", () => {
      render(<EpisodeAccessGate {...appOnly} />);

      for (const name of ["App Store", "Google Play"]) {
        const link = screen.getByRole("link", { name });
        expect(link.querySelector("img")).toBeNull();
        expect(link.textContent).toBe(name);
      }
    });

    it("leaves out a store the app is not listed in", () => {
      render(<EpisodeAccessGate {...appOnly} googlePlayUrl={undefined} />);

      expect(screen.getByRole("link", { name: "App Store" })).toBeDefined();
      expect(
        screen.queryByRole("link", {
          name: "Google Play",
        })
      ).toBeNull();
    });

    it("still says where the episode is sold when no store is listed", () => {
      render(
        <EpisodeAccessGate
          {...appOnly}
          appStoreUrl={undefined}
          googlePlayUrl={undefined}
        />
      );

      expect(anyPurchaseButton()).toBeNull();
      expect(
        screen.getByText(
          "This episode is sold in the app. Buy it there with this account, and it opens here as well."
        )
      ).toBeDefined();
      expect(
        screen.queryByRole("link", {
          name: "App Store",
        })
      ).toBeNull();
      expect(
        screen.queryByRole("link", {
          name: "Google Play",
        })
      ).toBeNull();
    });

    it("keeps the sign-in link for a guest who may have bought it in the app", () => {
      render(<EpisodeAccessGate {...appOnly} signedIn={false} />);

      expect(
        screen.getByText(
          "This episode is sold in the app. If you have already bought it there, sign in with the same account."
        )
      ).toBeDefined();
      expect(
        screen.getByRole("link", { name: "Sign in to read" })
      ).toBeDefined();
      expect(screen.getByRole("link", { name: "App Store" })).toBeDefined();
    });

    it("points to the app that sells through the stores without a web payment provider", () => {
      render(<EpisodeAccessGate {...appOnly} acceptsPayments={false} />);

      expect(
        screen.getByText(
          "This episode is sold in the app. Buy it there with this account, and it opens here as well."
        )
      ).toBeDefined();
      expect(screen.getByRole("link", { name: "App Store" })).toBeDefined();
      expect(
        screen.getByRole("link", {
          name: "Google Play",
        })
      ).toBeDefined();
    });

    it("leaves out a store whose app cannot sell it", () => {
      render(
        <EpisodeAccessGate
          {...appOnly}
          acceptsPayments={false}
          appPayments={{ appStore: true, googlePlay: false }}
        />
      );

      expect(
        screen.getByText(
          "This episode is sold in the app. Buy it there with this account, and it opens here as well."
        )
      ).toBeDefined();
      expect(screen.getByRole("link", { name: "App Store" })).toBeDefined();
      expect(
        screen.queryByRole("link", {
          name: "Google Play",
        })
      ).toBeNull();
    });

    it("says the site cannot take purchases when neither the site nor the app can sell it", () => {
      render(
        <EpisodeAccessGate
          {...appOnly}
          acceptsPayments={false}
          appPayments={{ appStore: false, googlePlay: false }}
        />
      );

      expect(
        screen.getByText(
          "This site cannot take purchases at the moment. Check whether your ticket has expired or has not been granted yet."
        )
      ).toBeDefined();
      expect(
        screen.queryByRole("link", {
          name: "App Store",
        })
      ).toBeNull();
    });

    it("offers no checkout while the app cannot sell it, even where the site takes payments", () => {
      render(
        <EpisodeAccessGate
          {...appOnly}
          appPayments={{ appStore: false, googlePlay: false }}
        />
      );

      expect(anyPurchaseButton()).toBeNull();
      expect(
        screen.getByText(
          "This site cannot take purchases at the moment. Check whether your ticket has expired or has not been granted yet."
        )
      ).toBeDefined();
      expect(
        screen.queryByRole("link", {
          name: "App Store",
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

    it("points to the app that sells it instead of saying nobody can", () => {
      render(<EpisodeAccessGate {...appSells} />);

      expect(
        screen.getByText(
          "This episode is sold in the app. Buy it there with this account, and it opens here as well."
        )
      ).toBeDefined();
      expect(screen.getByRole("link", { name: "App Store" })).toBeDefined();
      expect(
        screen.queryByRole("link", {
          name: "Google Play",
        })
      ).toBeNull();
      expect(anyPurchaseButton()).toBeNull();
    });

    it("offers the checkout instead once the site takes payments", () => {
      render(<EpisodeAccessGate {...appSells} acceptsPayments />);

      expect(purchaseButton()).toBeDefined();
      expect(
        screen.queryByRole("link", {
          name: "App Store",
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

    it("offers the rental and the permanent copy, each sending its own kind", () => {
      render(<EpisodeAccessGate {...rented} />);

      expect(kindOf(buyButton("$4.99"))).toBe("purchase");
      expect(kindOf(rentButton())).toBe("rental");
      expect(
        screen.queryByRole("button", { name: "Buy this episode" })
      ).toBeNull();
    });

    it("names each sale's price and the rental's period", () => {
      render(<EpisodeAccessGate {...rented} />);

      expect(
        screen.getByRole("button", { name: "Buy for $4.99" })
      ).toBeDefined();
      expect(
        screen.getByRole("button", { name: "Rent for 48 hours ($1.99)" })
      ).toBeDefined();
    });

    it("says each sale's price includes tax while the tenant states a rate", () => {
      render(<EpisodeAccessGate {...rented} taxIncluded />);

      const buy = screen.getByRole("button", {
        name: "Buy for $4.99 incl. tax",
      });

      const rent = screen.getByRole("button", {
        name: "Rent for 48 hours ($1.99 incl. tax)",
      });

      expect(kindOf(buy)).toBe("purchase");
      expect(kindOf(rent)).toBe("rental");
    });

    it("keeps the Shu on the permanent copy, and gives it to a ready ticket", () => {
      const { rerender } = render(<EpisodeAccessGate {...rented} />);

      expect(buyButton("$4.99").dataset.variant).toBe("secondary");
      expect(rentButton().dataset.variant).toBe("outline");

      rerender(
        <EpisodeAccessGate
          {...rented}
          waitFree={{ accessHours: 72, kind: "ready" }}
        />
      );

      expect(ticketButton()?.dataset.variant).toBe("secondary");
      expect(buyButton("$4.99").dataset.variant).toBe("outline");
      expect(rentButton().dataset.variant).toBe("outline");
    });

    it("sells the permanent copy alone while no currency can quote the prices", () => {
      render(<EpisodeAccessGate {...rented} currency={null} />);

      const button = screen.getByRole("button", {
        name: "Buy this episode",
      });

      expect(kindOf(button)).toBe("purchase");
      expect(
        screen.queryByRole("button", {
          name: /^Rent for/u,
        })
      ).toBeNull();
    });
  });

  describe("an episode under a campaign", () => {
    /** 23:59 on Sunday 11 October in UTC. */
    const campaign = { endsAt: "2026-10-11T23:59:00Z", price: 299 };
    const onCampaign = { ...props, acceptsPayments: true, campaign };

    it("quotes the campaign price over the actions, the regular one struck through, and until when", () => {
      const { container } = render(<EpisodeAccessGate {...onCampaign} />);

      expect(screen.getByText("$2.99")).toBeDefined();
      expect(container.querySelector("s")?.textContent).toContain("$4.99");
      expect(
        screen
          .getByText("Sale until Sun, Oct 11, 11:59 PM")
          .closest("time")
          ?.getAttribute("datetime")
      ).toBe(campaign.endsAt);
    });

    it("says the campaign price includes tax while the tenant states a rate", () => {
      render(<EpisodeAccessGate {...onCampaign} taxIncluded />);

      expect(screen.getByText("incl. tax")).toBeDefined();
      expect(
        screen.getByRole("button", { name: "Buy for $2.99 incl. tax" })
      ).toBeDefined();
    });

    it("names the campaign price on the button that buys the permanent copy", () => {
      render(<EpisodeAccessGate {...onCampaign} />);

      expect(kindOf(buyButton("$2.99"))).toBe("purchase");
      expect(
        screen.queryByRole("button", { name: "Buy this episode" })
      ).toBeNull();
    });

    it("leaves the rental at its own price", () => {
      render(
        <EpisodeAccessGate
          {...onCampaign}
          rentalPeriodHours={48}
          rentalPrice={199}
        />
      );

      expect(buyButton("$2.99")).toBeDefined();
      expect(rentButton()).toBeDefined();
    });

    it("quotes it to a guest as well", () => {
      render(<EpisodeAccessGate {...onCampaign} signedIn={false} />);

      expect(campaignEnd()).not.toBeNull();
      expect(
        screen.getByRole("link", { name: "Sign in to read" })
      ).toBeDefined();
    });

    it("quotes no price for an episode sold in the app, where the store sets it", () => {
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

    it("quotes nothing and sells the permanent copy plainly while no currency can quote it", () => {
      render(<EpisodeAccessGate {...onCampaign} currency={null} />);

      expect(campaignEnd()).toBeNull();
      expect(
        screen.getByRole("button", { name: "Buy this episode" })
      ).toBeDefined();
    });
  });

  it("sends the permanent copy as the one sale of an episode that is not rented", () => {
    render(<EpisodeAccessGate {...props} acceptsPayments />);

    expect(kindOf(purchaseButton())).toBe("purchase");
  });

  it("offers the checkout for an episode sold on the web alone", () => {
    render(
      <EpisodeAccessGate {...props} acceptsPayments purchaseSurface="web" />
    );

    expect(purchaseButton()).toBeDefined();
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

    it("links to it beside the purchase, which stays the one filled action", () => {
      render(
        <EpisodeAccessGate
          {...props}
          acceptsPayments
          nextFreeEpisode={nextFreeEpisode}
        />
      );

      const link = screen.getByRole("link", {
        name: "Read episode 4 for free",
      });

      expect(link.getAttribute("href")).toBe(
        "/series/SERIES_001/episodes/EPISODE_004"
      );
      expect(link.dataset.variant).toBe("link");
      expect(purchaseButton().dataset.variant).toBe("secondary");
    });

    it("offers it to a guest as well", () => {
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
          name: "Read episode 4 for free",
        })
      ).toBeDefined();
    });

    it("leaves the link out when no later episode is free", () => {
      render(<EpisodeAccessGate {...props} acceptsPayments />);

      expect(
        screen.queryByRole("link", {
          name: "Read episode 4 for free",
        })
      ).toBeNull();
    });
  });

  describe("wait-for-free", () => {
    it("offers a ready ticket as the Shu, ahead of the purchase", () => {
      render(
        <EpisodeAccessGate
          {...props}
          acceptsPayments
          waitFree={{ accessHours: 72, kind: "ready" }}
        />
      );

      expect(
        screen.getByText(
          "Your free ticket for this series is ready. It opens this episode for 72 hours."
        )
      ).toBeDefined();
      expect(ticketButton()?.dataset.variant).toBe("secondary");
      expect(purchaseButton().dataset.variant).toBe("outline");
      const form = ticketButton()?.closest("form");
      expect(
        form?.querySelector<HTMLInputElement>('input[name="episodeId"]')?.value
      ).toBe(props.episodeId);
    });

    it("heads the gate with a ready ticket instead of saying the episode is closed", () => {
      render(
        <EpisodeAccessGate
          {...props}
          acceptsPayments
          waitFree={{ accessHours: 72, kind: "ready" }}
        />
      );

      expect(
        screen.getByText("Your free ticket opens this episode")
      ).toBeDefined();
      expect(screen.queryByText("This episode is paid")).toBeNull();
      expect(screen.queryByText(PAYABLE_REASON)).toBeNull();
    });

    it("says when a recharging ticket is ready before why the episode is closed", () => {
      render(
        <EpisodeAccessGate
          {...props}
          acceptsPayments
          waitFree={{
            accessHours: 72,
            kind: "recharging",
            nextAvailableAt: NOW.add({ hours: 5 }).toString(),
          }}
        />
      );

      expect(document.body.textContent).toMatch(
        /Your next free ticket is ready in .+This episode can be read once you buy it\./u
      );
      expect(screen.getByText("This episode is paid")).toBeDefined();
    });

    it("counts down to a ticket that is still recharging", () => {
      render(
        <EpisodeAccessGate
          {...props}
          acceptsPayments
          waitFree={{
            accessHours: 72,
            kind: "recharging",
            nextAvailableAt: NOW.add({ hours: 5 }).toString(),
          }}
        />
      );

      expect(
        screen.getByText("Your next free ticket is ready in 5 hr.")
      ).toBeDefined();
      expect(ticketButton()).toBeNull();
      expect(purchaseButton().dataset.variant).toBe("secondary");
    });

    it("offers a recharged ticket without taking the Shu from the purchase", () => {
      render(
        <EpisodeAccessGate
          {...props}
          acceptsPayments
          waitFree={{
            accessHours: 72,
            kind: "recharging",
            nextAvailableAt: NOW.subtract({ minutes: 1 }).toString(),
          }}
        />
      );

      expect(ticketButton()?.dataset.variant).toBe("outline");
      expect(purchaseButton().dataset.variant).toBe("secondary");
    });

    it.each([
      { reason: PAYABLE_REASON, signedIn: true },
      { reason: GUEST_PAYABLE_REASON, signedIn: false },
    ])(
      "says a ticket cannot open one of the newest episodes before the general reason (signed in: $signedIn)",
      ({ reason, signedIn }) => {
        render(
          <EpisodeAccessGate
            {...props}
            acceptsPayments
            signedIn={signedIn}
            waitFree={{ kind: "excluded" }}
          />
        );

        expect(document.body.textContent).toContain(
          `This episode is paid${EXCLUDED_REASON}${reason}`
        );
        expect(ticketButton()).toBeNull();
      }
    );

    it("tells a guest that signing in brings a ticket", () => {
      render(
        <EpisodeAccessGate
          {...props}
          acceptsPayments
          signedIn={false}
          waitFree={{ kind: "guest" }}
        />
      );

      expect(
        screen.getByText(
          "This series is free if you wait: sign in to read this episode with a free ticket."
        )
      ).toBeDefined();
      expect(ticketButton()).toBeNull();
      expect(
        screen.getByRole("link", { name: "Sign in to read" }).dataset.variant
      ).toBe("secondary");
    });

    it("reports a ticket state that could not be read", () => {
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

    it("offers the payment with the coins the reader holds, as the Shu beside the purchase", () => {
      render(
        <EpisodeAccessGate {...props} acceptsPayments coinOffer={coinOffer} />
      );

      const button = coinPayButton();
      expect(button?.dataset.variant).toBe("secondary");
      expect(button?.textContent).toBe("Pay 300 Points");
      const form = button?.closest("form");
      expect(
        form?.querySelector<HTMLInputElement>('input[name="coins"]')?.value
      ).toBe("300");
      expect(
        form?.querySelector<HTMLInputElement>('input[name="idempotencyKey"]')
          ?.value
      ).toBe("payment-key");
      expect(purchaseButton().dataset.variant).toBe("outline");
      expect(coinPackButton()).toBeNull();
      expect(screen.getByText("You have 300 Points.")).toBeDefined();
    });

    it("offers the pack that covers the shortfall, with its expiry and the tenant's disclosures", () => {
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
      expect(button?.textContent).toBe(
        "Buy 600 Points (including 100 bonus) for ¥500"
      );
      const form = button?.closest("form");
      expect(
        form?.querySelector<HTMLInputElement>('input[name="episodeId"]')?.value
      ).toBe(props.episodeId);
      expect(purchaseButton().dataset.variant).toBe("secondary");
      expect(
        screen.getByText(
          "These Points can be spent for 180 days after purchase."
        )
      ).toBeDefined();
      expect(screen.getByText("Example Inc.")).toBeDefined();
      expect(
        screen
          .getByRole("link", { name: "Read the terms" })
          .getAttribute("href")
      ).toBe("https://example.com/terms");
    });

    it("offers the rental as the Shu when the coins cover it alone", () => {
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
      expect(button?.dataset.variant).toBe("secondary");
      expect(button?.textContent).toBe("Rent for 48 hours (100 Points)");
      expect(coinPayButton()).toBeNull();
      expect(purchaseButton().dataset.variant).toBe("outline");
    });

    it("keeps the Shu on the purchase when no rental is offered for coins", () => {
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
      expect(purchaseButton().dataset.variant).toBe("secondary");
    });

    it("sends the reader to every pack when none on sale is large enough", () => {
      render(
        <EpisodeAccessGate
          {...props}
          acceptsPayments
          coinOffer={{ ...coinOffer, balance: 0n, needed: 3000n }}
        />
      );

      expect(coinPackButton()).toBeNull();
      expect(
        screen.getByRole("link", { name: "Buy Points" }).getAttribute("href")
      ).toBe("/my/coins");
    });

    it("keeps the gate as it was where nothing is offered for coins", () => {
      render(<EpisodeAccessGate {...props} acceptsPayments />);

      expect(coinPayButton()).toBeNull();
      expect(coinPackButton()).toBeNull();
      expect(screen.queryByText(/^You have/u)).toBeNull();
      expect(purchaseButton().dataset.variant).toBe("secondary");
    });

    it("leaves the Shu with a ready ticket", () => {
      render(
        <EpisodeAccessGate
          {...props}
          acceptsPayments
          coinOffer={coinOffer}
          waitFree={{ accessHours: 72, kind: "ready" }}
        />
      );

      expect(ticketButton()?.dataset.variant).toBe("secondary");
      expect(coinPayButton()?.dataset.variant).toBe("outline");
    });
  });

  describe("a promotion code", () => {
    const sellable = {
      ...props,
      acceptsPayments: true,
      rentalPeriodHours: 48,
      rentalPrice: 199,
    };

    it("is not offered on a tenant that holds no code a reader could enter", () => {
      render(<EpisodeAccessGate {...sellable} />);

      expect(promotionCodeField()).toBeNull();
    });

    it("is not offered to a guest, who has no checkout to rewrite", () => {
      render(
        <EpisodeAccessGate
          {...sellable}
          promotionCode={{ kind: "none" }}
          signedIn={false}
        />
      );

      expect(promotionCodeField()).toBeNull();
    });

    it("is offered under the checkout buttons, folded away until used", () => {
      render(
        <EpisodeAccessGate {...sellable} promotionCode={{ kind: "none" }} />
      );

      expect(promotionCodeField()).not.toBeNull();
      expect(promotionCodeField()?.closest("details")?.open).toBe(false);
      expect(codeOf(buyButton("$4.99"))).toBeUndefined();
    });

    it("rewrites the price of each sale it applies to and carries it into that checkout", () => {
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
        name: /^Buy for \$3\.99/u,
      });

      expect(discounted.querySelector("s")?.textContent).toBe(
        "Price before the code $4.99"
      );
      expect(codeOf(discounted)).toBe("SPRING10");
      expect(codeOf(rentButton())).toBeUndefined();
      expect(screen.getByText("Code SPRING10 applied.")).toBeDefined();
      expect(promotionCodeField()?.closest("details")?.open).toBe(true);
    });

    it("says the discounted price includes tax where the tenant states a rate", () => {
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
          name: /^Buy for \$3\.99 incl\. tax/u,
        })
      ).toBeDefined();
      expect(
        screen.getByRole("button", {
          name: /^Rent for 48 hours \(\$1\.59 incl\. tax\)/u,
        })
      ).toBeDefined();
    });

    it("says why a code was refused and leaves the prices as they were", () => {
      render(
        <EpisodeAccessGate
          {...sellable}
          promotionCode={{ code: "NOPE", kind: "refused", reason: "expired" }}
        />
      );

      expect(screen.getByText("This code has expired.")).toBeDefined();
      expect(codeOf(buyButton("$4.99"))).toBeUndefined();
      expect(promotionCodeField()?.closest("details")?.open).toBe(true);
    });
  });

  describe("the payment provider", () => {
    const providers = [
      { displayName: "Stripe", id: "stripe", subscriptions: true },
      { displayName: "PAY.JP", id: "payjp", subscriptions: false },
    ];

    it("lets a signed-in reader choose between the tenant's providers, and sends the purchase through the one chosen", () => {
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

    it("keeps the one-step button on a tenant with one provider", () => {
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

    it("asks a guest nothing about the provider", () => {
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
