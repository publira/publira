// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ComponentProps, ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { RestrictedAgeRating } from "#lib/age-rating";

import * as AgeRatingGate from "./age-rating-gate";

const { mockConfirmAgeRatingAction } = vi.hoisted(() => ({
  mockConfirmAgeRatingAction: vi.fn<(formData: FormData) => Promise<void>>(),
}));

vi.mock("#lib/confirm-age-rating-action", () => ({
  confirmAgeRatingAction: mockConfirmAgeRatingAction,
}));

vi.mock("#components/locale-context", () => ({
  useLocale: () => "en",
  useTenantDefaultLocale: () => "en",
}));

vi.mock("#components/client-message", () => ({
  ClientMessage: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    ...props
  }: { children: ReactNode; href: string } & ComponentProps<"a">) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

afterEach(() => {
  cleanup();
  mockConfirmAgeRatingAction.mockReset();
});

const title = "“Night Side” is age-rated";

const renderGate = (rating: RestrictedAgeRating) =>
  render(
    <AgeRatingGate.Root rating={rating}>
      <AgeRatingGate.Heading>
        <AgeRatingGate.Title>{title}</AgeRatingGate.Title>
        <AgeRatingGate.Description />
      </AgeRatingGate.Heading>
      <AgeRatingGate.Actions>
        <AgeRatingGate.Confirm />
        <AgeRatingGate.Back href="/">Back to home</AgeRatingGate.Back>
      </AgeRatingGate.Actions>
    </AgeRatingGate.Root>
  );

describe("AgeRatingGate", () => {
  it("Says why the page is closed, and offers both ways out", () => {
    renderGate("r18");

    expect(screen.getByText(title)).not.toBeNull();
    expect(
      screen.getByRole("button", {
        name: "I am 18 or older",
      })
    ).not.toBeNull();
    expect(
      screen.getByText("Confirm that you are 18 or older to open this series.")
    ).not.toBeNull();
    expect(
      screen.getByRole("link", { name: "Back to home" }).getAttribute("href")
    ).toBe("/");
  });

  it("Words the confirmation of a rating this build does not know on its own", () => {
    renderGate("unknown");

    expect(
      screen.getByText(
        "This site does not recognize the age rating. Confirm that you are allowed to open this series."
      )
    ).not.toBeNull();
    expect(
      screen.getByRole("button", {
        name: "I am allowed to open this series",
      })
    ).not.toBeNull();
  });

  it.each<[RestrictedAgeRating, string]>([
    ["r15", "I am 15 or older"],
    ["r18", "I am 18 or older"],
    ["unknown", "I am allowed to open this series"],
  ])(
    "Sends the confirmation of %s to the server, which re-renders the page",
    async (rating, name) => {
      mockConfirmAgeRatingAction.mockResolvedValueOnce();
      renderGate(rating);

      fireEvent.click(screen.getByRole("button", { name }));

      await waitFor(() => {
        expect(mockConfirmAgeRatingAction).toHaveBeenCalledOnce();
      });
      expect(mockConfirmAgeRatingAction.mock.calls[0]?.[0].get("rating")).toBe(
        rating
      );
    }
  );

  it("Holds the button while the confirmation is on its way", async () => {
    // Never settles, so the form stays pending.
    const { promise } = Promise.withResolvers<undefined>();
    mockConfirmAgeRatingAction.mockReturnValueOnce(promise);
    renderGate("r15");

    const button = screen.getByRole("button", {
      name: "I am 15 or older",
    });

    fireEvent.click(button);

    await waitFor(() => {
      expect(button.hasAttribute("disabled")).toBe(true);
    });
  });
});
