// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PlatformDashboardRecentEvent } from "#lib/dashboard";

import { RecentEventRows } from "./recent-event-rows";

// The catalog is read on the server; the rows' keys are what is under test.
vi.mock("#components/message", () => ({
  Message: ({ message }: { message: string }) => message,
}));

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: ComponentProps<"a">) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const event = (
  overrides: Partial<PlatformDashboardRecentEvent> = {}
): PlatformDashboardRecentEvent => ({
  action: "operator_role_granted",
  actor: "operator_001",
  at: "2026-03-24T10:00:00Z",
  eventType: "operator_role_granted",
  target: "operator_002",
  targetName: "Riley Chen",
  ...overrides,
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("RecentEventRows", () => {
  it("keys apart events of one kind about one target in the same second", () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});

    render(
      <table>
        <tbody>
          <RecentEventRows
            events={[event(), event({ actor: "operator_003" })]}
            locale="en"
            timeZone="UTC"
          />
        </tbody>
      </table>
    );

    expect(screen.getAllByRole("row")).toHaveLength(2);
    expect(
      consoleError.mock.calls.filter(([message]) =>
        String(message).includes("same key")
      )
    ).toEqual([]);
  });
});
