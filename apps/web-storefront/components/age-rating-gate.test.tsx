// @vitest-environment jsdom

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
  ClientMessage: ({ message }: { message: string }) => message,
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
        name: "storefront.series.age_gate.confirm_r18",
      })
    ).not.toBeNull();
    expect(
      screen.getByText("storefront.series.age_gate.r18_description")
    ).not.toBeNull();
    expect(
      screen.getByRole("link", { name: "Back to home" }).getAttribute("href")
    ).toBe("/");
  });

  it("Words the confirmation of a rating this build does not know on its own", () => {
    renderGate("unknown");

    expect(
      screen.getByText("storefront.series.age_gate.unknown_description")
    ).not.toBeNull();
    expect(
      screen.getByRole("button", {
        name: "storefront.series.age_gate.confirm_unknown",
      })
    ).not.toBeNull();
  });

  it.each<RestrictedAgeRating>(["r15", "r18", "unknown"])(
    "Sends the confirmation of %s to the server, which re-renders the page",
    async (rating) => {
      mockConfirmAgeRatingAction.mockResolvedValueOnce();
      renderGate(rating);

      fireEvent.click(
        screen.getByRole("button", {
          name: `storefront.series.age_gate.confirm_${rating}`,
        })
      );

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
      name: "storefront.series.age_gate.confirm_r15",
    });

    fireEvent.click(button);

    await waitFor(() => {
      expect(button.hasAttribute("disabled")).toBe(true);
    });
  });
});
