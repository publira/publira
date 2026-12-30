// @vitest-environment jsdom

import { bindMessages } from "@publira/i18n";
import type { MessageKey, MessageValues } from "@publira/i18n";
import { sharedCatalog } from "@publira/i18n/catalog";
import type { SharedMessages } from "@publira/i18n/catalog";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { FreeUntilBadge } from "./free-until-badge";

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

afterEach(cleanup);

/** 23:59 on Sunday 11 October in Tokyo, and 07:59 that morning in Los Angeles. */
const FREE_UNTIL = "2026-10-11T14:59:00Z";

describe("FreeUntilBadge", () => {
  it("writes the end of the period in the tenant's time zone", () => {
    render(
      <FreeUntilBadge
        freeUntil={FREE_UNTIL}
        locale="en"
        timeZone="Asia/Tokyo"
      />
    );

    expect(screen.getByText("Free until Sun, Oct 11, 11:59 PM")).toBeDefined();
  });

  it("writes the end at a different hour in another time zone", () => {
    render(
      <FreeUntilBadge
        freeUntil={FREE_UNTIL}
        locale="en"
        timeZone="America/Los_Angeles"
      />
    );

    expect(screen.getByText("Free until Sun, Oct 11, 7:59 AM")).toBeDefined();
  });

  it("marks the end up as a machine-readable instant", () => {
    const { container } = render(
      <FreeUntilBadge
        freeUntil={FREE_UNTIL}
        locale="en"
        timeZone="Asia/Tokyo"
      />
    );

    expect(container.querySelector("time")?.getAttribute("datetime")).toBe(
      FREE_UNTIL
    );
  });

  it("says only that an episode the free-after-publication rule opened is free", () => {
    const { container } = render(
      <FreeUntilBadge
        freeUntil="9999-12-31T00:00:00Z"
        locale="en"
        timeZone="Asia/Tokyo"
      />
    );

    expect(screen.getByText("Free")).toBeDefined();
    expect(screen.queryByText(/^Free until/u)).toBeNull();
    expect(container.querySelector("time")).toBeNull();
  });
});
