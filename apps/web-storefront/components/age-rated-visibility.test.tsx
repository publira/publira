// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import {
  cleanup,
  render as renderWithoutProvider,
  screen,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AgeRatingConfirmationProvider } from "#lib/age-rating-confirmation";

import {
  AgeRatedHiddenNotice,
  AgeRatedStandIn,
  AgeRatedVisibility,
} from "./age-rated-visibility";

const COOKIE_NAME = "publira_web_storefront_age_rating";

/** Plays the `Set-Cookie` a confirmation leaves in the browser. */
const confirm = (value: string) => {
  // oxlint-disable-next-line unicorn/no-document-cookie -- the test plays the browser the server writes to
  document.cookie = `${COOKIE_NAME}=${value}; Path=/`;
};

const render = (ui: ReactNode) =>
  renderWithoutProvider(ui, {
    wrapper: ({ children }) => (
      <AgeRatingConfirmationProvider cookieName={COOKIE_NAME}>
        {children}
      </AgeRatingConfirmationProvider>
    ),
  });

vi.mock("#components/client-message", () => ({
  ClientMessage: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

vi.mock("#components/locale-context", () => ({
  useLocale: () => "en",
  useTenantDefaultLocale: () => "en",
}));

afterEach(() => {
  cleanup();
  confirm("; Max-Age=0");
});

describe("AgeRatedVisibility", () => {
  it("shows an unrestricted series without a confirmation", () => {
    render(
      <AgeRatedVisibility>
        <p>Open series</p>
      </AgeRatedVisibility>
    );

    expect(screen.getByText("Open series")).not.toBeNull();
  });

  it("hides a rated series until this browser confirms", () => {
    render(
      <AgeRatedVisibility rating="r18">
        <p>Rated series</p>
      </AgeRatedVisibility>
    );

    expect(screen.queryByText("Rated series")).toBeNull();
  });

  it("shows a rated series after this browser has confirmed", () => {
    confirm("r18");

    render(
      <AgeRatedVisibility rating="r18">
        <p>Rated series</p>
      </AgeRatedVisibility>
    );

    expect(screen.getByText("Rated series")).not.toBeNull();
  });

  it("keeps a rating this build does not know hidden until it is confirmed itself", () => {
    confirm("r18");

    const { rerender } = render(
      <AgeRatedVisibility rating="unknown">
        <p>Rated series</p>
      </AgeRatedVisibility>
    );

    expect(screen.queryByText("Rated series")).toBeNull();

    confirm("r18.unknown");
    rerender(
      <AgeRatedVisibility rating="unknown">
        <p>Rated series</p>
      </AgeRatedVisibility>
    );

    expect(screen.getByText("Rated series")).not.toBeNull();
  });
});

describe("AgeRatedStandIn", () => {
  it("stands in for a rated series until this browser confirms", () => {
    render(
      <AgeRatedStandIn rating="r18">
        <p>Stand-in</p>
      </AgeRatedStandIn>
    );

    expect(screen.getByText("Stand-in")).not.toBeNull();
  });

  it("gives way once this browser has confirmed", () => {
    confirm("r18");

    render(
      <AgeRatedStandIn rating="r18">
        <p>Stand-in</p>
      </AgeRatedStandIn>
    );

    expect(screen.queryByText("Stand-in")).toBeNull();
  });

  it("never stands in for an unrestricted series", () => {
    render(
      <AgeRatedStandIn>
        <p>Stand-in</p>
      </AgeRatedStandIn>
    );

    expect(screen.queryByText("Stand-in")).toBeNull();
  });
});

describe("AgeRatedHiddenNotice", () => {
  it("says rated hits are hidden while this browser has not confirmed", () => {
    render(<AgeRatedHiddenNotice ratings={[undefined, "r15"]} />);

    expect(
      screen.getByText("Some results stay hidden until you confirm your age.")
    ).not.toBeNull();
  });

  it("stays out of the way once every rating on the page is confirmed", () => {
    confirm("r18");

    render(<AgeRatedHiddenNotice ratings={["r15", "r18"]} />);

    expect(
      screen.queryByText("Some results stay hidden until you confirm your age.")
    ).toBeNull();
  });
});
