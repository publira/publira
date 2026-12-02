// @vitest-environment jsdom

import * as ConsoleLayout from "@publira/layouts/admin/console-layout";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PlatformMobileNavigation } from "./platform-mobile-navigation";

vi.mock("../lib/locale", () => ({
  getLocale: () => Promise.resolve("en"),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
}));

afterEach(() => {
  cleanup();
});

// A test of its own: the layout's tests prerender the shell with React's server
// renderer, which leaves its context values behind in the module graph, and a
// drawer rendered on the client after that reads them as a parent drawer.
describe("PlatformMobileNavigation", () => {
  it("opens a dialog named by its title and returns focus to the button that opened it", async () => {
    render(
      <ConsoleLayout.Root>
        {await PlatformMobileNavigation()}
      </ConsoleLayout.Root>
    );

    const trigger = screen.getByRole("button", { name: "Open navigation" });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");

    fireEvent.click(trigger);

    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("dialog", { name: "Navigation" })).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: "Close navigation" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(document.activeElement).toBe(trigger);
  });
});
