// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PaidPrice } from "./paid-price";

afterEach(cleanup);

// `<Message>` is an async Server Component, which the client renderer cannot
// mount. It resolves through the real catalog here, so the assertions stay on
// the copy a reader actually sees.
vi.mock("#components/message", () => ({
  Message: ({
    message,
    values,
  }: {
    message: MessageKey<SharedMessages>;
    values?: MessageValues;
  }) => bindMessages(sharedCatalog("en"), "en")(message, values),
}));

describe("PaidPrice", () => {
  it("writes the amount alone where no code discounted it", () => {
    const { container } = render(
      <PaidPrice
        currency="USD"
        listPrice={499}
        locale="en"
        price={499}
        promotionCode=""
      />
    );

    expect(container.textContent).toBe("$4.99");
    expect(container.querySelector("s")).toBeNull();
  });

  it("strikes the price before the code through beside what was paid, and names the code", () => {
    const { container } = render(
      <PaidPrice
        currency="USD"
        listPrice={499}
        locale="en"
        price={399}
        promotionCode="SPRING10"
      />
    );

    expect(screen.getByText("$3.99")).toBeDefined();
    expect(container.querySelector("s")?.textContent).toBe(
      "Price before the code $4.99"
    );
    expect(screen.getByText("Code SPRING10")).toBeDefined();
  });

  it("names no code for a discount taken on the provider's own page", () => {
    render(
      <PaidPrice
        currency="USD"
        listPrice={499}
        locale="en"
        price={399}
        promotionCode=""
      />
    );

    expect(screen.queryByText(/^Code/u)).toBeNull();
  });
});
