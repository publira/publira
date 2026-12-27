// @vitest-environment jsdom

import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminPageTestProvider } from "#components/admin-page-test-provider";
import { renderServerComponent } from "#lib/render-server-component";

import { PasswordSignInSection } from "./password-sign-in-section";

vi.mock("#lib/locale", async () => {
  const { loadAdminMessages } = await import("#lib/messages");

  return { getLocale: () => Promise.resolve("en"), loadAdminMessages };
});

vi.mock("../_lib/console-client-actions", () => ({
  setConsolePasswordSignInAction: vi.fn(),
}));

vi.mock("#components/reauthentication", () => ({ Request: () => null }));

const renderSection = (props: { disabled: boolean; hasClient: boolean }) =>
  renderServerComponent(
    <AdminPageTestProvider>
      <PasswordSignInSection {...props} revision={3n} tenantId="TENANT001" />
    </AdminPageTestProvider>
  );

const turnOff = () =>
  screen.getByRole<HTMLButtonElement>("button", { name: "Turn off" });

afterEach(cleanup);

describe("PasswordSignInSection", () => {
  it("can be turned off once the console has a client", async () => {
    await renderSection({ disabled: false, hasClient: true });

    expect(screen.getByText("On")).toBeDefined();
    expect(turnOff().disabled).toBe(false);
    expect(screen.queryByText(/^Set up a Google/u)).toBeNull();
  });

  it("cannot be turned off without a client, and says why", async () => {
    await renderSection({ disabled: false, hasClient: false });

    expect(turnOff().disabled).toBe(true);
    expect(screen.getByText(/^Set up a Google/u)).toBeDefined();
  });

  it("can only be turned on while it is off", async () => {
    await renderSection({ disabled: true, hasClient: true });

    expect(screen.getByText("Off")).toBeDefined();
    expect(screen.getByRole("button", { name: "Turn on" })).toBeDefined();
    expect(screen.queryByRole("button", { name: "Turn off" })).toBeNull();
  });
});
