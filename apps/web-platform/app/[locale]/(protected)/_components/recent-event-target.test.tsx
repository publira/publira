// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { PlatformDashboardRecentEvent } from "#lib/dashboard";

import { RecentEventTarget } from "./recent-event-target";

vi.mock("next/link", () => ({
  default: ({ children, href, ...props }: ComponentProps<"a">) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const renderTarget = (event: Partial<PlatformDashboardRecentEvent>) =>
  render(
    <RecentEventTarget
      event={{
        action: "",
        actor: "",
        at: "2026-03-24T10:00:00Z",
        eventType: "tenant_created",
        target: "",
        targetName: "",
        ...event,
      }}
    />
  );

afterEach(() => {
  cleanup();
});

describe("RecentEventTarget", () => {
  it("names the tenant a tenant event is about and links to it", () => {
    renderTarget({
      eventType: "tenant_created",
      target: "tnt_1",
      targetName: "Hoshikawa Comics",
    });

    expect(
      screen
        .getByRole("link", { name: "Hoshikawa Comics" })
        .getAttribute("href")
    ).toBe("/tenants/tnt_1");
  });

  it("names the operator an operator event is about and links to them", () => {
    renderTarget({
      eventType: "operator_role_granted",
      target: "usr_1",
      targetName: "Platform Admin",
    });

    expect(
      screen.getByRole("link", { name: "Platform Admin" }).getAttribute("href")
    ).toBe("/operators/usr_1");
  });

  it("names the reader an end-user event is about and links to them", () => {
    renderTarget({
      eventType: "end_user_created",
      target: "eu_1",
      targetName: "Reader One",
    });

    expect(
      screen.getByRole("link", { name: "Reader One" }).getAttribute("href")
    ).toBe("/users/eu_1");
  });

  it("falls back to the public id when the server sends no name", () => {
    renderTarget({ eventType: "tenant_created", target: "tnt_1" });

    expect(
      screen.getByRole("link", { name: "tnt_1" }).getAttribute("href")
    ).toBe("/tenants/tnt_1");
  });

  it("names an event of a kind with no page without linking it", () => {
    const { container } = renderTarget({
      eventType: "something_new",
      target: "x_1",
      targetName: "Something",
    });

    expect(screen.queryByRole("link")).toBeNull();
    expect(container.textContent).toBe("Something");
  });

  it("shows a dash when the event names no target at all", () => {
    const { container } = renderTarget({ eventType: "something_new" });

    expect(container.textContent).toBe("-");
  });
});
